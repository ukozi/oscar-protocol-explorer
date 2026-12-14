package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"
	"strings"

	"github.com/mk6i/open-oscar-server/wire"
)

// NoteExample is the example of a place in a notes file.
type NoteExample struct {
	Title  string          `json:"title"`
	Note   *string         `json:"note"`
	Struct string          `json:"struct"`
	Values json.RawMessage `json:"values"`
}

// encodeExample encodes the example of a SNAC or a frame with the server's encoder.
// Layer 1 is the FLAP header, layer 2 the SNAC header and the body, layer 3 the body fields.
// A frame has no SNAC header: layer 2 is the payload.
func encodeExample(id string, ex NoteExample, recs map[string]ImplRecord, places map[string]bool) (*Example, error) {
	e, err := encode(id, ex, recs, places)
	if err != nil {
		return nil, fmt.Errorf("%s: example: %w", id, err)
	}
	return e, nil
}

func encode(id string, ex NoteExample, recs map[string]ImplRecord, places map[string]bool) (*Example, error) {
	rec, ok := recs[id]
	if !ok {
		return nil, fmt.Errorf("no %s record", implementation)
	}
	raw, err := decodeValues(ex.Values)
	if err != nil {
		return nil, fmt.Errorf("values: %w", err)
	}
	obj, ok := raw.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("values: want an object")
	}
	seq, err := header(obj, "flap", "sequence", 16)
	if err != nil {
		return nil, err
	}
	reqID, err := header(obj, "snac", "requestId", 32)
	if err != nil {
		return nil, err
	}

	frame := strings.HasPrefix(id, "frames/")
	frameType := wire.FLAPFrameData
	var fg, sub uint64
	if frame {
		if _, ok := obj["snac"]; ok {
			return nil, fmt.Errorf("snac: a frame has no SNAC header")
		}
		v, err := strconv.ParseUint(rec.Value, 16, 8)
		if err != nil {
			return nil, fmt.Errorf("frame type %q: %w", rec.Value, err)
		}
		frameType = uint8(v)
	} else {
		parts := strings.Split(id, "/")
		if len(parts) != 2 {
			return nil, fmt.Errorf("an example goes on a SNAC or a frame")
		}
		fg, _ = strconv.ParseUint(parts[0], 16, 16)
		sub, _ = strconv.ParseUint(parts[1], 16, 16)
	}

	fields := map[string]any{}
	for k, v := range obj {
		if k != "flap" && k != "snac" {
			fields[k] = v
		}
	}
	name := ex.Struct
	if name == "" {
		name = rec.Struct
	}
	var body reflect.Value
	var payload bytes.Buffer
	if !frame {
		if err := wire.MarshalBE(wire.SNACFrame{FoodGroup: uint16(fg), SubGroup: uint16(sub), RequestID: uint32(reqID)}, &payload); err != nil {
			return nil, err
		}
	}
	start := flapHeader + payload.Len()
	if name == "" {
		if len(fields) > 0 {
			return nil, fmt.Errorf("values: no struct to fill")
		}
	} else {
		if body, err = newStruct(name); err != nil {
			return nil, err
		}
		if err := fill(body, fields, ""); err != nil {
			return nil, err
		}
		if err := wire.MarshalBE(body.Interface(), &payload); err != nil {
			return nil, err
		}
	}
	var packet bytes.Buffer
	if err := wire.MarshalBE(wire.FLAPFrame{StartMarker: 42, FrameType: frameType, Sequence: uint16(seq), Payload: payload.Bytes()}, &packet); err != nil {
		return nil, err
	}

	w := &walker{places: places}
	if _, err := w.fields(reflect.ValueOf(wire.FLAPFrameDisconnect{StartMarker: 42, FrameType: frameType, Sequence: uint16(seq)}), nil, 0, 1, ""); err != nil {
		return nil, err
	}
	w.add(4, 2, 1, "Length", uintShown(uint64(payload.Len()), 2), "")
	if !frame {
		if _, err := w.fields(reflect.ValueOf(wire.SNACFrame{FoodGroup: uint16(fg), SubGroup: uint16(sub), RequestID: uint32(reqID)}), nil, flapHeader, 2, ""); err != nil {
			return nil, err
		}
	}
	end := start
	if body.IsValid() {
		label := "Body"
		if frame {
			label = "Payload"
		}
		w.add(start, packet.Len()-start, 2, label, name, "")
		if end, err = w.fields(body, fields, start, 3, id); err != nil {
			return nil, err
		}
	}
	if end != packet.Len() {
		return nil, fmt.Errorf("the fields end at byte %d and the packet has %d", end, packet.Len())
	}

	out := &Example{Title: ex.Title, Note: ex.Note, BuiltFrom: implementation, Segments: w.segs}
	for _, b := range packet.Bytes() {
		out.Bytes = append(out.Bytes, fmt.Sprintf("%02x", b))
	}
	return out, nil
}

const flapHeader = 6

// header reads a number of the flap or snac object; it is 1 when not set.
func header(obj map[string]any, key, field string, bits int) (uint64, error) {
	raw, ok := obj[key]
	if !ok {
		return 1, nil
	}
	h, ok := raw.(map[string]any)
	if !ok {
		return 0, fmt.Errorf("%s: want an object", key)
	}
	for k := range h {
		if k != field {
			return 0, fmt.Errorf("%s.%s: not a key of %s", key, k, key)
		}
	}
	v, ok := h[field]
	if !ok {
		return 1, nil
	}
	n, err := parseUint(v, bits)
	if err != nil {
		return 0, fmt.Errorf("%s.%s: %w", key, field, err)
	}
	return n, nil
}

type walker struct {
	places map[string]bool
	segs   []Segment
}

// add keeps a segment with bytes. The place is set when the catalog names it.
func (w *walker) add(off, n, layer int, label, value, place string) {
	if n == 0 {
		return
	}
	s := Segment{Offset: off, Length: n, Layer: layer, Label: label, Value: value}
	if place != "" && w.places[place] {
		s.Place = &place
	}
	w.segs = append(w.segs, s)
}

// fields maps the fields of struct v from off and gives the offset after them.
// raw holds the values of v; under is the place of the TLVs of v.
func (w *walker) fields(v reflect.Value, raw any, off, layer int, under string) (int, error) {
	obj, _ := raw.(map[string]any)
	t := v.Type()
	for i := range t.NumField() {
		f, fv := t.Field(i), v.Field(i)
		n, err := measure(f, fv)
		if err != nil {
			return 0, fmt.Errorf("%s: %w", f.Name, err)
		}
		if tlvBlock(f.Type) {
			if err := w.tlvBlock(f, obj[f.Name], n, off, layer, under); err != nil {
				return 0, err
			}
		} else {
			w.add(off, n, layer, f.Name, shown(fv, obj[f.Name]), "")
			if err := w.parts(f, fv, obj[f.Name], n, off, layer+1, under); err != nil {
				return 0, err
			}
		}
		off += n
	}
	return off, nil
}

// measure encodes a field alone, with its oscar tag, and gives its size.
func measure(f reflect.StructField, v reflect.Value) (int, error) {
	t := reflect.StructOf([]reflect.StructField{{Name: "V", Type: f.Type, Tag: f.Tag}})
	one := reflect.New(t).Elem()
	one.Field(0).Set(v)
	var buf bytes.Buffer
	if err := wire.MarshalBE(one.Interface(), &buf); err != nil {
		return 0, err
	}
	return buf.Len(), nil
}

func size(v reflect.Value) (int, error) {
	var buf bytes.Buffer
	err := wire.MarshalBE(v.Interface(), &buf)
	return buf.Len(), err
}

// tlvBlock maps a TLV block in place: its prefix, then one segment per TLV.
func (w *walker) tlvBlock(f reflect.StructField, raw any, n, off, layer int, under string) error {
	nodes, err := buildTLVs(raw, f.Name)
	if err != nil {
		return err
	}
	total := 0
	for _, nd := range nodes {
		total += 4 + len(nd.value)
	}
	tag := string(f.Tag)
	if f.Type != tlvListType {
		tag += string(f.Type.Field(0).Tag)
	}
	w.prefix(off, n-total, layer, tag, len(nodes), total)
	off += n - total
	for _, nd := range nodes {
		if err := w.tlv(nd, off, layer, under); err != nil {
			return err
		}
		off += 4 + len(nd.value)
	}
	return nil
}

// tlv maps a TLV; its contents open the next layer.
func (w *walker) tlv(nd tlvNode, off, layer int, under string) error {
	id := under + "/" + hex4(uint64(nd.tag))
	label := nd.name
	switch {
	case label != "":
	case imData(under):
		label = fragmentLabel(uint8(nd.tag >> 8))
	default:
		label = "TLV " + hex4(uint64(nd.tag))
	}
	w.add(off, 4+len(nd.value), layer, label, nd.shown, id)
	off += 4
	switch {
	case nd.inner != nil:
		for _, in := range nd.inner {
			if err := w.tlv(in, off, layer+1, id); err != nil {
				return err
			}
			off += 4 + len(in.value)
		}
	case nd.st.IsValid():
		if _, err := w.fields(nd.st, nd.raw, off, layer+1, typePlace(nd.st.Type(), id)); err != nil {
			return err
		}
	}
	return nil
}

// imData tells if id is the IM data TLV of an ICBM SNAC, which holds channel 1 fragments.
func imData(id string) bool {
	p := strings.Split(id, "/")
	return len(p) == 3 && p[0] == "0004" && p[2] == "0002"
}

var fragmentNames = map[uint8]string{0x05: "Features", 0x01: "Message text"}

// fragmentLabel names a fragment by the id in the high byte of its tag.
func fragmentLabel(id uint8) string {
	if name, ok := fragmentNames[id]; ok {
		return fmt.Sprintf("%s (fragment %02X)", name, id)
	}
	return fmt.Sprintf("Fragment %02X", id)
}

// parts maps the contents of a struct or a slice of structs at the next layer.
func (w *walker) parts(f reflect.StructField, v reflect.Value, raw any, n, off, layer int, under string) error {
	if v.Kind() == reflect.Pointer {
		if v.IsNil() {
			return nil
		}
		v = v.Elem()
	}
	switch {
	case v.Kind() == reflect.Struct:
		plain, err := size(v)
		if err != nil {
			return err
		}
		w.prefix(off, n-plain, layer, string(f.Tag), 0, plain)
		_, err = w.fields(v, raw, off+n-plain, layer, typePlace(v.Type(), under))
		return err
	case v.Kind() == reflect.Slice && v.Type().Elem().Kind() == reflect.Struct:
		list, _ := raw.([]any)
		sizes := make([]int, v.Len())
		total := 0
		for i := range sizes {
			s, err := size(v.Index(i))
			if err != nil {
				return err
			}
			sizes[i], total = s, total+s
		}
		w.prefix(off, n-total, layer, string(f.Tag), v.Len(), total)
		off += n - total
		under = typePlace(v.Type().Elem(), under)
		for i, s := range sizes {
			var item any
			if i < len(list) {
				item = list[i]
			}
			w.add(off, s, layer, fmt.Sprintf("%s[%d]", f.Name, i), v.Type().Elem().Name(), "")
			if _, err := w.fields(v.Index(i), item, off, layer+1, under); err != nil {
				return err
			}
			off += s
		}
	}
	return nil
}

// typePlace gives the place of a shared type t, else under.
func typePlace(t reflect.Type, under string) string {
	if t.PkgPath() != reflect.TypeFor[wire.SNACFrame]().PkgPath() {
		return under
	}
	for id, name := range sharedTypes {
		if t.Name() == name {
			return id
		}
	}
	return under
}

// prefix maps a count or length prefix of n bytes.
func (w *walker) prefix(off, n, layer int, tag string, count, length int) {
	if strings.Contains(tag, "count_prefix") {
		w.add(off, n, layer, "Count", uintShown(uint64(count), n), "")
	} else {
		w.add(off, n, layer, "Length", uintShown(uint64(length), n), "")
	}
}

// shown gives the value of a field as its segment shows it.
func shown(v reflect.Value, raw any) string {
	switch v.Kind() {
	case reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return uintShown(v.Uint(), v.Type().Bits()/8)
	case reflect.String:
		return v.String()
	case reflect.Struct:
		return v.Type().Name()
	case reflect.Pointer:
		if !v.IsNil() {
			return v.Type().Elem().Name()
		}
	case reflect.Slice, reflect.Array:
		if v.Type().Elem().Kind() != reflect.Uint8 {
			return ""
		}
		if s, ok := raw.(string); ok && !strings.HasPrefix(s, "hex:") {
			return s
		}
		b := make([]byte, v.Len())
		for i := range b {
			b[i] = byte(v.Index(i).Uint())
		}
		return hexShown(b)
	}
	return ""
}

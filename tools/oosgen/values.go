package main

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"strconv"
	"strings"

	"github.com/mk6i/open-oscar-server/wire"
)

var tlvListType = reflect.TypeFor[wire.TLVList]()

// tlvBlock tells if t is TLVList or a struct that only embeds TLVList.
func tlvBlock(t reflect.Type) bool {
	if t == tlvListType {
		return true
	}
	return t.Kind() == reflect.Struct && t.NumField() == 1 && t.Field(0).Anonymous && t.Field(0).Type == tlvListType
}

func join(path, name string) string {
	if path == "" {
		return name
	}
	return path + "." + name
}

// decodeValues reads JSON with numbers kept as json.Number.
func decodeValues(raw json.RawMessage) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, err
	}
	return v, nil
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// fill sets v from a JSON value. The errors name the field path.
func fill(v reflect.Value, raw any, path string) error {
	t := v.Type()
	if tlvBlock(t) {
		nodes, err := buildTLVs(raw, path)
		if err != nil {
			return err
		}
		list := wire.TLVList{}
		for _, n := range nodes {
			list = append(list, wire.TLV{Tag: n.tag, Value: n.value})
		}
		if t == tlvListType {
			v.Set(reflect.ValueOf(list))
		} else {
			v.Field(0).Set(reflect.ValueOf(list))
		}
		return nil
	}
	switch t.Kind() {
	case reflect.Struct:
		obj, ok := raw.(map[string]any)
		if !ok {
			return fmt.Errorf("%s: want an object for %s", path, t.Name())
		}
		for _, k := range sortedKeys(obj) {
			f, ok := t.FieldByName(k)
			if !ok || len(f.Index) != 1 || !f.IsExported() {
				return fmt.Errorf("%s: %s has no field %s", join(path, k), t.Name(), k)
			}
			if err := fill(v.Field(f.Index[0]), obj[k], join(path, k)); err != nil {
				return err
			}
		}
		return nil
	case reflect.Pointer:
		if raw == nil {
			return nil
		}
		p := reflect.New(t.Elem())
		if err := fill(p.Elem(), raw, path); err != nil {
			return err
		}
		v.Set(p)
		return nil
	case reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		n, err := parseUint(raw, t.Bits())
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		v.SetUint(n)
		return nil
	case reflect.String:
		s, ok := raw.(string)
		if !ok {
			return fmt.Errorf("%s: want a string", path)
		}
		v.SetString(s)
		return nil
	case reflect.Slice, reflect.Array:
		if t.Elem().Kind() == reflect.Uint8 {
			b, err := parseBytes(raw)
			if err != nil {
				return fmt.Errorf("%s: %w", path, err)
			}
			if t.Kind() == reflect.Slice {
				v.SetBytes(b)
			} else if len(b) != t.Len() {
				return fmt.Errorf("%s: want %d bytes, got %d", path, t.Len(), len(b))
			} else {
				reflect.Copy(v, reflect.ValueOf(b))
			}
			return nil
		}
		list, ok := raw.([]any)
		if !ok {
			return fmt.Errorf("%s: want an array", path)
		}
		if t.Kind() == reflect.Slice {
			v.Set(reflect.MakeSlice(t, len(list), len(list)))
		} else if len(list) != t.Len() {
			return fmt.Errorf("%s: want %d items, got %d", path, t.Len(), len(list))
		}
		for i, item := range list {
			if err := fill(v.Index(i), item, fmt.Sprintf("%s[%d]", path, i)); err != nil {
				return err
			}
		}
		return nil
	}
	return fmt.Errorf("%s: type %s is not supported", path, t)
}

// parseUint reads a JSON number or a string 0x....
func parseUint(raw any, bits int) (uint64, error) {
	var n uint64
	var err error
	switch r := raw.(type) {
	case json.Number:
		n, err = strconv.ParseUint(r.String(), 10, bits)
	case string:
		if !strings.HasPrefix(r, "0x") {
			return 0, fmt.Errorf("%q is not a number or a string 0x...", r)
		}
		n, err = strconv.ParseUint(r[2:], 16, bits)
	default:
		return 0, fmt.Errorf("want a number or a string 0x...")
	}
	if err != nil {
		return 0, fmt.Errorf("%v is not an unsigned %d-bit number", raw, bits)
	}
	return n, nil
}

// parseBytes reads "hex:0a0b" as bytes and any other string as text.
func parseBytes(raw any) ([]byte, error) {
	s, ok := raw.(string)
	if !ok {
		return nil, fmt.Errorf("want a string hex:... or a text")
	}
	if h, ok := strings.CutPrefix(s, "hex:"); ok {
		return hex.DecodeString(h)
	}
	return []byte(s), nil
}

// newStruct gives a zero value of a wire struct that the encoder can fill.
func newStruct(name string) (reflect.Value, error) {
	t, ok := registry[name]
	if !ok {
		return reflect.Value{}, fmt.Errorf("%q is not a struct of wire", name)
	}
	for i := range t.NumField() {
		if !t.Field(i).IsExported() {
			return reflect.Value{}, fmt.Errorf("%s has unexported fields", name)
		}
	}
	return reflect.New(t).Elem(), nil
}

// tlvNode is one TLV of an example and what its segment shows.
type tlvNode struct {
	tag   uint16
	name  string
	value []byte
	shown string
	inner []tlvNode     // kind tlvs
	st    reflect.Value // kind struct
	raw   any           // the values of kind struct
}

// buildTLVs reads a list of TLV objects.
func buildTLVs(raw any, path string) ([]tlvNode, error) {
	list, ok := raw.([]any)
	if raw != nil && !ok {
		return nil, fmt.Errorf("%s: want an array of TLVs", path)
	}
	var out []tlvNode
	for i, item := range list {
		n, err := buildTLV(item, fmt.Sprintf("%s[%d]", path, i))
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, nil
}

func buildTLV(raw any, path string) (tlvNode, error) {
	obj, ok := raw.(map[string]any)
	if !ok {
		return tlvNode{}, fmt.Errorf("%s: want a TLV object", path)
	}
	var n tlvNode
	kind := ""
	for _, k := range sortedKeys(obj) {
		switch k {
		case "tag", "name", "values":
		case "hex", "text", "uint16", "uint32", "tlvs", "struct":
			if kind != "" {
				return n, fmt.Errorf("%s: %s and %s: a TLV has one value", path, kind, k)
			}
			kind = k
		default:
			return n, fmt.Errorf("%s: %s: not a TLV key", join(path, k), k)
		}
	}
	tag, ok := obj["tag"].(string)
	v, err := strconv.ParseUint(tag, 16, 16)
	if !ok || len(tag) != 4 || err != nil {
		return n, fmt.Errorf("%s: tag: want four hex digits", path)
	}
	n.tag = uint16(v)
	if name, ok := obj["name"]; ok {
		if n.name, ok = name.(string); !ok {
			return n, fmt.Errorf("%s: name: want a string", path)
		}
	}
	if _, ok := obj["values"]; ok && kind != "struct" {
		return n, fmt.Errorf("%s: values: only a struct TLV has values", path)
	}

	at := join(path, kind)
	val := obj[kind]
	switch kind {
	case "hex":
		s, _ := val.(string)
		if n.value, err = hex.DecodeString(s); err != nil || s == "" {
			return n, fmt.Errorf("%s: want hex digits", at)
		}
		n.shown = hexShown(n.value)
	case "text":
		s, ok := val.(string)
		if !ok {
			return n, fmt.Errorf("%s: want a string", at)
		}
		n.value, n.shown = []byte(s), s
	case "uint16", "uint32":
		bits := 16
		if kind == "uint32" {
			bits = 32
		}
		u, err := parseUint(val, bits)
		if err != nil {
			return n, fmt.Errorf("%s: %w", at, err)
		}
		n.value = make([]byte, bits/8)
		for i := range n.value {
			n.value[i] = byte(u >> (8 * (len(n.value) - 1 - i)))
		}
		n.shown = uintShown(u, bits/8)
	case "tlvs":
		if n.inner, err = buildTLVs(val, at); err != nil {
			return n, err
		}
		var buf bytes.Buffer
		for _, in := range n.inner {
			if err := wire.MarshalBE(wire.TLV{Tag: in.tag, Value: in.value}, &buf); err != nil {
				return n, fmt.Errorf("%s: %w", at, err)
			}
		}
		n.value = buf.Bytes()
	case "struct":
		name, _ := val.(string)
		if n.st, err = newStruct(name); err != nil {
			return n, fmt.Errorf("%s: %w", at, err)
		}
		n.raw = obj["values"]
		if n.raw != nil {
			if err := fill(n.st, n.raw, join(path, "values")); err != nil {
				return n, err
			}
		}
		var buf bytes.Buffer
		if err := wire.MarshalBE(n.st.Interface(), &buf); err != nil {
			return n, fmt.Errorf("%s: %w", at, err)
		}
		n.value, n.shown = buf.Bytes(), name
	}
	return n, nil
}

func hexShown(b []byte) string {
	parts := make([]string, len(b))
	for i, c := range b {
		parts[i] = fmt.Sprintf("%02x", c)
	}
	return strings.Join(parts, " ")
}

func uintShown(v uint64, size int) string {
	return fmt.Sprintf("0x%0*X", size*2, v)
}

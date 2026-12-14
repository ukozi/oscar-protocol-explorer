package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

const imValues = `{
  "flap": { "sequence": "0x2f" },
  "snac": { "requestId": 7 },
  "Cookie": "0x4a3f910c5e77a218",
  "ChannelID": 1,
  "ScreenName": "chattyKathy",
  "TLVRestBlock": [
    { "tag": "0002", "name": "IM_DATA", "tlvs": [
      { "tag": "0501", "hex": "01" },
      { "tag": "0101", "struct": "ICBMCh1Message", "values": { "Charset": 0, "Language": 0, "Text": "hi" } }
    ] },
    { "tag": "0003", "name": "REQUEST_HOST_ACK" }
  ]
}`

const imBytes = "2a 02 00 2f 00 37 " +
	"00 04 00 06 00 00 00 00 00 07 " +
	"4a 3f 91 0c 5e 77 a2 18 " +
	"00 01 " +
	"0b 63 68 61 74 74 79 4b 61 74 68 79 " +
	"00 02 00 0f 05 01 00 01 01 01 01 00 06 00 00 00 00 68 69 " +
	"00 03 00 00"

func placesOf(recs map[string]ImplRecord) map[string]bool {
	out := map[string]bool{}
	for id := range recs {
		out[id] = true
	}
	return out
}

func encodeIM(t *testing.T, values string) (*Example, error) {
	t.Helper()
	recs := catalogRecords(t)
	ex := NoteExample{Title: "An IM", Struct: "SNAC_0x04_0x06_ICBMChannelMsgToHost", Values: json.RawMessage(values)}
	return encodeExample("0004/0006", ex, recs, placesOf(recs))
}

func spans(e *Example, layer int) [][2]int {
	var out [][2]int
	for _, s := range e.Segments {
		if s.Layer == layer {
			out = append(out, [2]int{s.Offset, s.Length})
		}
	}
	return out
}

func TestEncodeIM(t *testing.T) {
	e, err := encodeIM(t, imValues)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(e.Bytes, " "); got != strings.ToLower(imBytes) {
		t.Fatalf("bytes:\n got %s\nwant %s", got, strings.ToLower(imBytes))
	}
	if len(e.Bytes) != 61 || e.BuiltFrom != "open-oscar-server" || e.Note != nil {
		t.Errorf("got %d bytes, builtFrom %q, note %v", len(e.Bytes), e.BuiltFrom, e.Note)
	}

	for layer, want := range map[int][][2]int{
		1: {{0, 1}, {1, 1}, {2, 2}, {4, 2}},
		2: {{6, 2}, {8, 2}, {10, 2}, {12, 4}, {16, 45}},
		3: {{16, 8}, {24, 2}, {26, 12}, {38, 19}, {57, 4}},
	} {
		if got := spans(e, layer); !reflect.DeepEqual(got, want) {
			t.Errorf("layer %d: got %v, want %v", layer, got, want)
		}
	}

	var tlv, text *Segment
	for i, s := range e.Segments {
		if s.Layer == 3 && s.Offset == 38 {
			tlv = &e.Segments[i]
		}
		if s.Layer == 5 && s.Offset == 55 {
			text = &e.Segments[i]
		}
	}
	if tlv == nil || tlv.Place == nil || *tlv.Place != "0004/0006/0002" {
		t.Errorf("TLV 0002: got %+v", tlv)
	}
	if text == nil || text.Length != 2 || text.Value != "hi" {
		t.Errorf("text: got %+v", text)
	}
}

func labels(e *Example, layer int) []string {
	var out []string
	for _, s := range e.Segments {
		if s.Layer == layer {
			out = append(out, s.Label)
		}
	}
	return out
}

func TestEncodeIMFragments(t *testing.T) {
	values := strings.Replace(imValues, `"tag": "0501", "hex": "01" }`, `"tag": "0501", "hex": "01" }, { "tag": "0701", "hex": "02" }`, 1)
	values = strings.Replace(values, `, "name": "REQUEST_HOST_ACK"`, "", 1)
	e, err := encodeIM(t, values)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := labels(e, 4), []string{"Features (fragment 05)", "Fragment 07", "Message text (fragment 01)"}; !reflect.DeepEqual(got, want) {
		t.Errorf("layer 4: got %v, want %v", got, want)
	}
	if got := labels(e, 3); got[len(got)-1] != "TLV 0003" {
		t.Errorf("layer 3: got %v, want TLV 0003 last", got)
	}
}

func TestEncodeValueThatDoesNotFit(t *testing.T) {
	for field, values := range map[string]string{
		"ChannelID": `{ "ChannelID": "one" }`,
		"Nickname":  `{ "Nickname": "chattyKathy" }`,
	} {
		_, err := encodeIM(t, values)
		if err == nil || !strings.Contains(err.Error(), "0004/0006") || !strings.Contains(err.Error(), field) {
			t.Errorf("%s: got %v, want an error that names 0004/0006 and %s", field, err, field)
		}
	}
}

func TestEncodeStructWithUnexportedFields(t *testing.T) {
	values := `{ "TLVRestBlock": [ { "tag": "0002", "struct": "FlapClient" } ] }`
	_, err := encodeIM(t, values)
	if err == nil || !strings.Contains(err.Error(), "FlapClient") {
		t.Errorf("got %v, want an error that names FlapClient", err)
	}
}

func TestEncodeFrame(t *testing.T) {
	recs := catalogRecords(t)
	values := `{ "flap": { "sequence": 1 }, "FLAPVersion": 1, "TLVRestBlock": [ { "tag": "0006", "hex": "0a0b" } ] }`
	e, err := encodeExample("frames/flap-signon", NoteExample{Title: "Sign on", Values: json.RawMessage(values)}, recs, placesOf(recs))
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(e.Bytes, " "); got != "2a 01 00 01 00 0a 00 00 00 01 00 06 00 02 0a 0b" {
		t.Errorf("bytes: got %s", got)
	}
	want := map[int][][2]int{1: {{0, 1}, {1, 1}, {2, 2}, {4, 2}}, 2: {{6, 10}}, 3: {{6, 4}, {10, 6}}}
	for layer, w := range want {
		if got := spans(e, layer); !reflect.DeepEqual(got, w) {
			t.Errorf("layer %d: got %v, want %v", layer, got, w)
		}
	}

	e, err = encodeExample("frames/flap-signoff", NoteExample{Title: "Sign off", Values: json.RawMessage(`{}`)}, recs, placesOf(recs))
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(e.Bytes, " "); got != "2a 04 00 01 00 00" {
		t.Errorf("sign-off bytes: got %s", got)
	}
	if got := spans(e, 2); got != nil {
		t.Errorf("sign-off layer 2: got %v", got)
	}
}

func TestRegistryMatchesSource(t *testing.T) {
	want, err := renderRegistry(mustLoad(t))
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile("registry_gen.go")
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Error(`registry_gen.go is out of date; run "go run . registry"`)
	}
}

func TestGenerateBadExample(t *testing.T) {
	dir := t.TempDir()
	manifest, err := os.ReadFile("../../catalog/manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	notes := `{"places": {"0004/0006": {"example": {"title": "An IM", "values": {"ChannelID": "one"}}}}}`
	if err := os.MkdirAll(filepath.Join(dir, "notes"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), manifest, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "notes", "0004.json"), []byte(notes), 0o644); err != nil {
		t.Fatal(err)
	}

	err = generate(dir)
	if err == nil || !strings.Contains(err.Error(), "0004/0006") || !strings.Contains(err.Error(), "ChannelID") {
		t.Fatalf("generate: got %v, want an error that names 0004/0006 and ChannelID", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "implementations")); !os.IsNotExist(err) {
		t.Error("generate wrote files before it failed")
	}
}

// A TLV of a shared type links to the place under the type, not under the SNAC.
func TestEncodeSharedTypeTLV(t *testing.T) {
	recs := catalogRecords(t)
	values := `{
  "Cookie": "0x1d6be0477a3c9f52",
  "ChannelID": 1,
  "TLVUserInfo": {
    "ScreenName": "breezyBob",
    "WarningLevel": 0,
    "TLVBlock": [ { "tag": "0003", "uint32": 1000 } ]
  },
  "TLVRestBlock": [ { "tag": "0003" } ]
}`
	ex := NoteExample{Title: "An IM", Struct: "SNAC_0x04_0x07_ICBMChannelMsgToClient", Values: json.RawMessage(values)}
	e, err := encodeExample("0004/0007", ex, recs, placesOf(recs))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, s := range e.Segments {
		if s.Place != nil && strings.HasSuffix(*s.Place, "/0003") {
			got = append(got, *s.Place)
		}
	}
	if want := []string{"types/user-info/0003", "0004/0007/0003"}; !reflect.DeepEqual(got, want) {
		t.Errorf("places: got %v, want %v", got, want)
	}
}

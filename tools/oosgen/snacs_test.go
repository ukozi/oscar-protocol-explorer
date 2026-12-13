package main

import (
	"reflect"
	"testing"
)

func mustLoad(t *testing.T) *Source {
	t.Helper()
	mod, err := serverModule()
	if err != nil {
		t.Fatal(err)
	}
	s, err := loadSource(mod.Dir)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestSnacRecords(t *testing.T) {
	recs := snacRecords(mustLoad(t))

	r := recs["0004/0006"]
	if r.State != "handled" || r.Constant != "ICBMChannelMsgToHost" || r.Value != "0006" ||
		r.Struct != "SNAC_0x04_0x06_ICBMChannelMsgToHost" || r.Handler != "ICBMChannelMsgToHost" {
		t.Errorf("0004/0006: got %+v", r)
	}
	want := []ImplField{
		{Name: "Cookie", Type: "uint64"},
		{Name: "ChannelID", Type: "uint16"},
		{Name: "ScreenName", Type: "string", Tag: "len_prefix=uint8"},
		{Name: "TLVRestBlock", Type: "TLVRestBlock"},
	}
	if !reflect.DeepEqual(r.Fields, want) {
		t.Errorf("0004/0006 fields: got %+v", r.Fields)
	}

	for id, state := range map[string]string{"0004/0007": "sent", "0017/0002": "handled", "0004/000E": "defined"} {
		if recs[id].State != state {
			t.Errorf("%s: state %q, want %q", id, recs[id].State, state)
		}
	}
	if h := recs["0017/0002"].Handler; h != "BUCPLogin" {
		t.Errorf("0017/0002: handler %q", h)
	}
	if _, ok := recs["0004/00FF"]; ok {
		t.Error("0004/00FF: the server does not name it")
	}

	fg := recs["0004"]
	if fg.State != "named" || fg.Constant != "ICBM" || fg.Value != "0004" {
		t.Errorf("0004: got %+v", fg)
	}

	structs, handled := 0, 0
	for _, r := range recs {
		if r.Struct != "" {
			structs++
		}
		if r.State == "handled" {
			handled++
		}
	}
	if structs < 100 {
		t.Errorf("%d records have a struct, want at least 100", structs)
	}
	if handled < 60 {
		t.Errorf("%d records are handled, want at least 60", handled)
	}
}

// Two structs share a number: the one whose name ends the constant wins.
func TestSnacRecordsSharedNumber(t *testing.T) {
	recs := snacRecords(mustLoad(t))
	for id, want := range map[string]string{
		"0001/0004": "SNAC_0x01_0x04_OServiceServiceRequest",
		"000D/0009": "SNAC_0x0D_0x09_ChatNavNavInfo",
		"000F/0004": "SNAC_0x0F_0x04_KeywordListQuery",
		"0015/0002": "SNAC_0x15_0x02_BQuery",
	} {
		if got := recs[id].Struct; got != want {
			t.Errorf("%s: struct %q, want %q", id, got, want)
		}
	}
}

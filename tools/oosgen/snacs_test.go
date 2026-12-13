package main

import (
	"reflect"
	"strings"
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

// A food group that SubGroupName does not list gets its SNAC constants from its const block.
func TestSnacRecordsBlockConstants(t *testing.T) {
	recs := snacRecords(mustLoad(t))
	for id, want := range map[string]ImplRecord{
		"0005/0001": {State: "sent", Constant: "AdvertErr", Value: "0001"},
		"0005/0002": {State: "defined", Constant: "AdvertAdsQuery", Value: "0002"},
		"0005/0003": {State: "defined", Constant: "AdvertAdsReply", Value: "0003"},
		"0008/0002": {State: "defined", Constant: "PopupDisplay", Value: "0002"},
	} {
		if got := recs[id]; !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %+v, want %+v", id, got, want)
		}
	}
	if c := recs["050C/0002"].Constant; c != "KerberosLoginRequest" {
		t.Errorf("050C/0002: constant %q", c)
	}
	for _, id := range []string{"000A/0014", "050C/0401"} {
		if r, ok := recs[id]; ok {
			t.Errorf("%s: error code %q is not a SNAC", id, r.Constant)
		}
	}
	for id, r := range recs {
		if strings.Contains(r.Constant, "TLV") {
			t.Errorf("%s: constant %q is a TLV tag", id, r.Constant)
		}
	}
}

// A field of an anonymous struct keeps its wire tag.
func TestSnacRecordsNestedTags(t *testing.T) {
	recs := snacRecords(mustLoad(t))
	for id, want := range map[string]ImplField{
		"0003/0004": {Name: "Buddies", Type: "[]struct{ScreenName string `oscar:\"len_prefix=uint8\"`}"},
		"0001/0007": {Name: "RateGroups", Type: "[]struct{ID uint16; Pairs []struct{FoodGroup uint16; SubGroup uint16} `oscar:\"count_prefix=uint16\"`}"},
	} {
		found := false
		for _, f := range recs[id].Fields {
			if f.Name == want.Name {
				found = true
				if !reflect.DeepEqual(f, want) {
					t.Errorf("%s %s: got %+v, want %+v", id, want.Name, f, want)
				}
			}
		}
		if !found {
			t.Errorf("%s: no field %s", id, want.Name)
		}
	}
}

// The server answers a SNAC that has no route with subgroup 1 of its food group.
func TestSnacRecordsErrorSent(t *testing.T) {
	recs := snacRecords(mustLoad(t))
	for _, id := range []string{"0003/0001", "0017/0001", "0018/0001"} {
		if r := recs[id]; r.State != "sent" {
			t.Errorf("%s: state %q, want sent", id, r.State)
		}
	}
	if r := recs["0003/0001"]; r.Constant != "BuddyErr" {
		t.Errorf("0003/0001: constant %q", r.Constant)
	}
	for id, r := range recs {
		if r.State == "defined" && strings.HasSuffix(id, "/0001") && len(id) == 9 {
			t.Errorf("%s: an error SNAC is defined", id)
		}
	}
}

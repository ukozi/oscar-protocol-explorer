package main

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func catalogRecords(t *testing.T) map[string]ImplRecord {
	t.Helper()
	maps, err := loadConstantMaps("../../catalog")
	if err != nil {
		t.Fatal(err)
	}
	recs, err := allRecords(mustLoad(t), maps)
	if err != nil {
		t.Fatal(err)
	}
	return recs
}

func TestTLVRecords(t *testing.T) {
	recs := catalogRecords(t)

	want := ImplRecord{State: "named", Constant: "ICBMTLVRequestHostAck", Value: "0003"}
	for _, id := range []string{"0004/0006/0003", "0004/0007/0003"} {
		if !reflect.DeepEqual(recs[id], want) {
			t.Errorf("%s: got %+v", id, recs[id])
		}
	}

	// A constant that names a SNAC is not a tag, though it has the prefix.
	if c := recs["types/user-info/000F"].Constant; c != "OServiceUserInfoOnlineTime" {
		t.Errorf("types/user-info/000F: constant %q", c)
	}
	if _, ok := recs["types/user-info/000E"]; ok {
		t.Error("types/user-info/000E: OServiceUserInfoQuery is a SNAC")
	}
}

func TestTypeRecords(t *testing.T) {
	recs := catalogRecords(t)

	r := recs["types/user-info"]
	var names []string
	for _, f := range r.Fields {
		names = append(names, f.Name)
	}
	if r.Struct != "TLVUserInfo" || !reflect.DeepEqual(names, []string{"ScreenName", "WarningLevel", "TLVBlock"}) {
		t.Errorf("types/user-info: got %+v", r)
	}
	if s := recs["types/feedbag-item"].Struct; s != "FeedbagItem" {
		t.Errorf("types/feedbag-item: struct %q", s)
	}
}

func TestVariantRecords(t *testing.T) {
	recs := catalogRecords(t)

	n := 0
	for id := range recs {
		if strings.HasPrefix(id, "0015/0002/meta-07D0-") {
			n++
		}
	}
	if n < 30 {
		t.Errorf("%d variants under 0015/0002, want at least 30", n)
	}
	r := recs["0015/0002/meta-07D0-04BA"]
	if r.Constant != "ICQDBQueryMetaReqShortInfo" || r.Value != "04BA" || r.Struct != "ICQ_0x07D0_0x04BA_DBQueryMetaReqShortInfo" {
		t.Errorf("0015/0002/meta-07D0-04BA: got %+v", r)
	}
	if s := recs["0015/0003/meta-07DA-00C8"].Struct; s != "ICQ_0x07DA_0x00C8_DBQueryMetaReplyBasicInfo" {
		t.Errorf("0015/0003/meta-07DA-00C8: struct %q", s)
	}
}

func TestVariantStates(t *testing.T) {
	recs := catalogRecords(t)

	for id, want := range map[string][2]string{
		"0015/0002/meta-07D0-04BA": {"handled", "ShortUserInfo"},
		"0015/0002/meta-07D0-04D0": {"handled", "FullUserInfo"},
		"0015/0002/meta-07D0-03EA": {"handled", "SetBasicInfo"},
		"0015/0002/meta-07D0-0758": {"defined", ""},
		"0015/0003/meta-07DA-00C8": {"sent", ""},
		"0015/0003/meta-07DA-0064": {"sent", ""},
	} {
		if r := recs[id]; r.State != want[0] || r.Handler != want[1] {
			t.Errorf("%s: state %q handler %q, want %q %q", id, r.State, r.Handler, want[0], want[1])
		}
	}
}

func TestFrameRecords(t *testing.T) {
	recs := catalogRecords(t)

	for id, constant := range map[string]string{
		"frames/flap-signon":    "FLAPFrameSignon",
		"frames/flap-data":      "FLAPFrameData",
		"frames/flap-signoff":   "FLAPFrameSignoff",
		"frames/flap-keepalive": "FLAPFrameKeepAlive",
	} {
		if c := recs[id].Constant; c != constant {
			t.Errorf("%s: constant %q, want %q", id, c, constant)
		}
	}
	for _, id := range []string{"frames/flap-signon", "frames/flap-data", "frames/flap-signoff", "frames/flap-keepalive"} {
		if s := recs[id].State; s != "handled" {
			t.Errorf("%s: state %q, want handled", id, s)
		}
	}
	if s := recs["frames/flap-signon"].Struct; s != "FLAPSignonFrame" {
		t.Errorf("frames/flap-signon: struct %q", s)
	}
}

func TestGenerateUnknownPrefix(t *testing.T) {
	dir := t.TempDir()
	manifest, err := os.ReadFile("../../catalog/manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	notes := `{"places": {}, "constants": {"open-oscar-server": [{"prefix": "NoSuchPrefix", "under": ["0004/0006"]}]}}`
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
	if err == nil || !strings.Contains(err.Error(), "NoSuchPrefix") {
		t.Fatalf("generate: got %v, want an error that names NoSuchPrefix", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "implementations")); !os.IsNotExist(err) {
		t.Error("generate wrote files before it failed")
	}
}

func TestGenerateNoPlace(t *testing.T) {
	maps := []ConstantMap{{Prefix: "ICBMTLV", Under: []string{"0004/0FFF"}}}
	_, err := allRecords(mustLoad(t), maps)
	if err == nil || !strings.Contains(err.Error(), "0004/0FFF") {
		t.Fatalf("got %v, want an error that names 0004/0FFF", err)
	}
	maps = []ConstantMap{{Prefix: "ICBMTLV"}}
	if _, err := allRecords(mustLoad(t), maps); err == nil || !strings.Contains(err.Error(), "ICBMTLV") {
		t.Fatalf("got %v, want an error that names ICBMTLV", err)
	}
}

func TestTLVRecordsWholeName(t *testing.T) {
	maps := []ConstantMap{{Prefix: "LoginTLVTagsScreenName", Under: []string{"0017/0006"}}}
	recs, err := allRecords(mustLoad(t), maps)
	if err != nil {
		t.Fatal(err)
	}
	want := ImplRecord{State: "named", Constant: "LoginTLVTagsScreenName", Value: "0001"}
	if !reflect.DeepEqual(recs["0017/0006/0001"], want) {
		t.Errorf("0017/0006/0001: got %+v", recs["0017/0006/0001"])
	}
	for id := range recs {
		if strings.HasPrefix(id, "0017/0006/") && id != "0017/0006/0001" {
			t.Errorf("%s: only the named constant is a tag", id)
		}
	}
}

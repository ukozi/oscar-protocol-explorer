package main

import (
	"strconv"
	"strings"
)

// Shared types, by place id.
var sharedTypes = map[string]string{
	"types/user-info":    "TLVUserInfo",
	"types/feedbag-item": "FeedbagItem",
}

// FLAP frames that are not SNACs: the frame type constant and the struct of the payload, if any.
var flapFrames = map[string][2]string{
	"frames/flap-signon":    {"FLAPFrameSignon", "FLAPSignonFrame"},
	"frames/flap-data":      {"FLAPFrameData", ""},
	"frames/flap-signoff":   {"FLAPFrameSignoff", ""},
	"frames/flap-keepalive": {"FLAPFrameKeepAlive", ""},
}

// ICQ meta request types and the ICQ SNAC that carries each, by constant.
var metaSNACs = map[string]string{
	"ICQDBQueryMetaReq":   "ICQDBQuery",
	"ICQDBQueryMetaReply": "ICQDBReply",
}

func (s *Source) structRecord(id, name string) ImplRecord {
	st, ok := s.Structs[name]
	if !ok {
		panic("wire." + name + ": struct not found (" + id + ")")
	}
	return ImplRecord{State: "defined", Struct: name, Fields: structFields(st)}
}

func typeRecords(s *Source) map[string]ImplRecord {
	out := map[string]ImplRecord{}
	for id, name := range sharedTypes {
		out[id] = s.structRecord(id, name)
	}
	return out
}

func frameRecords(s *Source) map[string]ImplRecord {
	out := map[string]ImplRecord{}
	for id, f := range flapFrames {
		r := ImplRecord{State: "defined"}
		if f[1] != "" {
			r = s.structRecord(id, f[1])
		}
		r.Constant, r.Value = f[0], hex4(s.value(f[0]))
		out[id] = r
	}
	return out
}

// icqStruct reads a name ICQ_0x<request type>_0x<subtype>_<Name>.
func icqStruct(name string) (req, sub uint64, ok bool) {
	parts := strings.SplitN(name, "_", 4)
	if len(parts) != 4 || parts[0] != "ICQ" {
		return 0, 0, false
	}
	req, err1 := strconv.ParseUint(parts[1], 0, 16)
	sub, err2 := strconv.ParseUint(parts[2], 0, 16)
	return req, sub, err1 == nil && err2 == nil
}

// variantRecords gives one variant per ICQ meta subtype that a constant or a struct names.
func variantRecords(s *Source) map[string]ImplRecord {
	parent := map[uint64]string{}
	for req, snac := range metaSNACs {
		parent[s.value(req)] = snacID(s.value("ICQ"), s.value(snac))
	}
	variant := func(req, sub uint64) string {
		p, ok := parent[req]
		if !ok {
			panic("ICQ request type " + hex4(req) + ": no SNAC carries it")
		}
		return p + "/meta-" + hex4(req) + "-" + hex4(sub)
	}

	out := map[string]ImplRecord{}
	for _, block := range s.constBlocks() {
		for _, c := range block {
			for prefix := range metaSNACs {
				if !strings.HasPrefix(c, prefix) || c == prefix {
					continue
				}
				id := variant(s.value(prefix), s.value(c))
				if _, ok := out[id]; !ok {
					out[id] = ImplRecord{State: "defined", Constant: c, Value: hex4(s.value(c))}
				}
			}
		}
	}
	for _, n := range s.Order {
		req, sub, ok := icqStruct(n)
		if !ok {
			continue
		}
		id := variant(req, sub)
		r := out[id]
		if r.Struct != "" {
			continue
		}
		st := s.structRecord(id, n)
		r.State, r.Struct, r.Fields, r.Value = "defined", st.Struct, st.Fields, hex4(sub)
		out[id] = r
	}
	return out
}

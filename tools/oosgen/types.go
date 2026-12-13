package main

import (
	"go/ast"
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
	handled := map[string]bool{}
	for _, r := range caseRoutes(s.Oscar["server.go"], "FrameType") {
		handled[r.sub] = true
	}
	out := map[string]ImplRecord{}
	for id, f := range flapFrames {
		r := ImplRecord{State: "defined"}
		if f[1] != "" {
			r = s.structRecord(id, f[1])
		}
		if handled[f[0]] {
			r.State = "handled"
		}
		r.Constant, r.Value = f[0], hex4(s.value(f[0]))
		out[id] = r
	}
	return out
}

// caseRoutes reads the cases wire.C of each switch on x.<field>, with the first method each case calls on the receiver.
func caseRoutes(f *ast.File, field string) []route {
	var out []route
	for _, d := range f.Decls {
		fn, ok := d.(*ast.FuncDecl)
		if !ok || fn.Body == nil {
			continue
		}
		recv := ""
		if fn.Recv != nil && len(fn.Recv.List[0].Names) == 1 {
			recv = fn.Recv.List[0].Names[0].Name
		}
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			sw, ok := n.(*ast.SwitchStmt)
			if !ok || fieldOf(sw.Tag) != field {
				return true
			}
			for _, st := range sw.Body.List {
				cc := st.(*ast.CaseClause)
				for _, e := range cc.List {
					if c := wireName(e); c != "" {
						out = append(out, route{sub: c, handler: receiverCall(cc.Body, recv)})
					}
				}
			}
			return true
		})
	}
	return out
}

// receiverCall gives M for the first call recv.M(...) in a case body.
func receiverCall(body []ast.Stmt, recv string) string {
	found := ""
	for _, st := range body {
		ast.Inspect(st, func(n ast.Node) bool {
			if found != "" {
				return false
			}
			if call, ok := n.(*ast.CallExpr); ok {
				if sel, ok := call.Fun.(*ast.SelectorExpr); ok {
					if id, ok := sel.X.(*ast.Ident); ok && recv != "" && id.Name == recv {
						found = sel.Sel.Name
					}
				}
			}
			return found == ""
		})
	}
	return found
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
// A subtype that handler.go routes is handled; a subtype that the food group services use is sent.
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
	// subtype gives the variant of a meta subtype constant, else "".
	subtype := func(c string) string {
		for prefix := range metaSNACs {
			if strings.HasPrefix(c, prefix) && c != prefix {
				return variant(s.value(prefix), s.value(c))
			}
		}
		return ""
	}

	out := map[string]ImplRecord{}
	for _, block := range s.constBlocks() {
		for _, c := range block {
			if id := subtype(c); id != "" {
				if _, ok := out[id]; !ok {
					out[id] = ImplRecord{State: "defined", Constant: c, Value: hex4(s.value(c))}
				}
			}
		}
	}

	handled := map[string]string{}
	for _, r := range caseRoutes(s.Oscar["handler.go"], "ReqSubType") {
		if id := subtype(r.sub); id != "" {
			if _, ok := handled[id]; !ok {
				handled[id] = r.handler
			}
		}
	}
	sent := map[string]bool{}
	for _, f := range s.FoodGroup {
		ast.Inspect(f, func(n ast.Node) bool {
			if e, ok := n.(ast.Expr); ok {
				if id := subtype(wireName(e)); id != "" {
					sent[id] = true
				}
			}
			return true
		})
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
	for id, r := range out {
		if h, ok := handled[id]; ok {
			r.State, r.Handler = "handled", h
		} else if sent[id] {
			r.State = "sent"
		}
		out[id] = r
	}
	return out
}

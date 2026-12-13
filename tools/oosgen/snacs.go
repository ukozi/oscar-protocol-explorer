package main

import (
	"fmt"
	"go/ast"
	"go/token"
	"go/types"
	"reflect"
	"sort"
	"strconv"
	"strings"
)

func hex4(v uint64) string {
	if v > 0xFFFF {
		panic(fmt.Sprintf("0x%X: not a 16-bit number", v))
	}
	return fmt.Sprintf("%04X", v)
}

func snacID(fg, sub uint64) string { return hex4(fg) + "/" + hex4(sub) }

// foodGroups lists the constants of the block that holds the keys of foodGroupName.
func (s *Source) foodGroups() []string {
	lit := s.mapLiteral("foodGroupName")
	if lit == nil || len(lit.Elts) == 0 {
		panic("wire.foodGroupName: not found")
	}
	first := lit.Elts[0].(*ast.KeyValueExpr).Key.(*ast.Ident).Name
	for _, block := range s.constBlocks() {
		for _, n := range block {
			if n == first {
				return block
			}
		}
	}
	panic("wire." + first + ": no const block")
}

// subGroups gives the SNAC constants that SubGroupName names, by place id.
func (s *Source) subGroups() (ids map[string]string, fgOf map[string]string) {
	lit := s.mapLiteral("subGroupName")
	if lit == nil {
		panic("wire.subGroupName: not found")
	}
	ids, fgOf = map[string]string{}, map[string]string{}
	for _, e := range lit.Elts {
		kv := e.(*ast.KeyValueExpr)
		fg := kv.Key.(*ast.Ident).Name
		for _, inner := range kv.Value.(*ast.CompositeLit).Elts {
			c := inner.(*ast.KeyValueExpr).Key.(*ast.Ident).Name
			ids[snacID(s.value(fg), s.value(c))] = c
			fgOf[c] = fg
		}
	}
	return ids, fgOf
}

// addBlockConstants adds the SNAC constants of the food groups that SubGroupName does not list.
// A SNAC constant starts with the food group name and is in a const block with other constants of that group.
func (s *Source) addBlockConstants(ids, fgOf map[string]string) {
	listed := map[string]bool{}
	for _, e := range s.mapLiteral("subGroupName").Elts {
		listed[e.(*ast.KeyValueExpr).Key.(*ast.Ident).Name] = true
	}
	fgs := s.foodGroups()
	for _, block := range s.constBlocks() {
		for _, fg := range fgs {
			if listed[fg] {
				continue
			}
			var own []string
			for _, c := range block {
				if len(c) > len(fg) && strings.HasPrefix(c, fg) && !strings.Contains(c, "TLV") && !isErrorCode(c, fg) {
					own = append(own, c)
				}
			}
			if len(own) < 2 {
				continue
			}
			for _, c := range own {
				id := snacID(s.value(fg), s.value(c))
				if _, ok := ids[id]; !ok {
					ids[id], fgOf[c] = c, fg
				}
			}
		}
	}
}

// isErrorCode is true for <fg>Err<Name>, an error code. <fg>Err is the error SNAC.
func isErrorCode(c, fg string) bool {
	return strings.HasPrefix(c, fg+"Err") && len(c) > len(fg+"Err")
}

type route struct{ fg, sub, handler string }

// handlerRoutes reads the cases of switch inFrame.SubGroup in Handler.Handle.
func (s *Source) handlerRoutes() []route {
	var out []route
	for _, d := range s.Oscar["handler.go"].Decls {
		fn, ok := d.(*ast.FuncDecl)
		if !ok || fn.Name.Name != "Handle" || fn.Recv == nil || types.ExprString(fn.Recv.List[0].Type) != "Handler" {
			continue
		}
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			sw, ok := n.(*ast.SwitchStmt)
			if !ok || fieldOf(sw.Tag) != "FoodGroup" {
				return true
			}
			for _, st := range sw.Body.List {
				fgCase := st.(*ast.CaseClause)
				for _, fgExpr := range fgCase.List {
					fg := wireName(fgExpr)
					for _, inner := range fgCase.Body {
						sub, ok := inner.(*ast.SwitchStmt)
						if !ok || fieldOf(sub.Tag) != "SubGroup" {
							continue
						}
						for _, cs := range sub.Body.List {
							cc := cs.(*ast.CaseClause)
							for _, c := range cc.List {
								out = append(out, route{fg, wireName(c), returnedMethod(cc.Body)})
							}
						}
					}
				}
			}
			return false
		})
	}
	return out
}

func returnedMethod(body []ast.Stmt) string {
	for _, st := range body {
		if ret, ok := st.(*ast.ReturnStmt); ok && len(ret.Results) == 1 {
			if call, ok := ret.Results[0].(*ast.CallExpr); ok {
				return fieldOf(call.Fun)
			}
		}
	}
	return ""
}

// serverRoutes reads the cases x.FoodGroup == wire.F && x.SubGroup == wire.S in server.go.
func (s *Source) serverRoutes() []route {
	var out []route
	ast.Inspect(s.Oscar["server.go"], func(n ast.Node) bool {
		cc, ok := n.(*ast.CaseClause)
		if !ok {
			return true
		}
		for _, e := range cc.List {
			and, ok := e.(*ast.BinaryExpr)
			if !ok || and.Op != token.LAND {
				continue
			}
			fg, sub := compare(and.X, "FoodGroup"), compare(and.Y, "SubGroup")
			if fg != "" && sub != "" {
				out = append(out, route{fg, sub, serviceCall(cc.Body)})
			}
		}
		return true
	})
	return out
}

// compare gives C for the expression x.<field> == wire.C, else "".
func compare(e ast.Expr, field string) string {
	b, ok := e.(*ast.BinaryExpr)
	if !ok || b.Op != token.EQL || fieldOf(b.X) != field {
		return ""
	}
	return wireName(b.Y)
}

// serviceCall gives M for the first call x.service.M(...) in a case body.
func serviceCall(body []ast.Stmt) string {
	found := ""
	for _, st := range body {
		ast.Inspect(st, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok || found != "" {
				return found == ""
			}
			if sel, ok := call.Fun.(*ast.SelectorExpr); ok {
				if inner, ok := sel.X.(*ast.SelectorExpr); ok {
					if _, ok := inner.X.(*ast.Ident); ok {
						found = sel.Sel.Name
					}
				}
			}
			return found == ""
		})
	}
	return found
}

// sentFrames reads the literals wire.SNACFrame{FoodGroup: wire.F, SubGroup: wire.S}.
// anyErr is true when a literal has SubGroup 1 and a FoodGroup that is not a wire constant.
func (s *Source) sentFrames(fgOf map[string]string) (out []route, anyErr bool) {
	files := append([]*ast.File{}, s.FoodGroup...)
	names := make([]string, 0, len(s.Oscar))
	for n := range s.Oscar {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		files = append(files, s.Oscar[n])
	}
	for _, f := range files {
		ast.Inspect(f, func(n ast.Node) bool {
			lit, ok := n.(*ast.CompositeLit)
			if !ok || wireName(lit.Type) != "SNACFrame" {
				return true
			}
			var fg, sub string
			var fgExpr, subExpr ast.Expr
			for _, e := range lit.Elts {
				kv, ok := e.(*ast.KeyValueExpr)
				if !ok {
					continue
				}
				switch kv.Key.(*ast.Ident).Name {
				case "FoodGroup":
					fg, fgExpr = wireName(kv.Value), kv.Value
				case "SubGroup":
					sub, subExpr = wireName(kv.Value), kv.Value
				}
			}
			if fgExpr != nil && fg == "" && intLit(subExpr) == 1 {
				anyErr = true
			}
			if fg == "" {
				fg = fgOf[sub]
			}
			if fg != "" && sub != "" {
				out = append(out, route{fg: fg, sub: sub})
			}
			return true
		})
	}
	return out, anyErr
}

// intLit gives the value of an integer literal, else -1.
func intLit(e ast.Expr) int64 {
	lit, ok := e.(*ast.BasicLit)
	if !ok || lit.Kind != token.INT {
		return -1
	}
	v, err := strconv.ParseInt(lit.Value, 0, 64)
	if err != nil {
		return -1
	}
	return v
}

// oscarTag gives the oscar key of a field tag.
func oscarTag(f *ast.Field) string {
	if f.Tag == nil {
		return ""
	}
	raw, err := strconv.Unquote(f.Tag.Value)
	if err != nil {
		panic(err)
	}
	return reflect.StructTag(raw).Get("oscar")
}

// typeString prints a type like types.ExprString, but keeps the oscar tag of each field of an anonymous struct.
func typeString(e ast.Expr) string {
	switch t := e.(type) {
	case *ast.ArrayType:
		n := ""
		if t.Len != nil {
			n = types.ExprString(t.Len)
		}
		return "[" + n + "]" + typeString(t.Elt)
	case *ast.StarExpr:
		return "*" + typeString(t.X)
	case *ast.MapType:
		return "map[" + typeString(t.Key) + "]" + typeString(t.Value)
	case *ast.StructType:
		var parts []string
		for _, f := range t.Fields.List {
			var names []string
			for _, n := range f.Names {
				names = append(names, n.Name)
			}
			p := typeString(f.Type)
			if len(names) > 0 {
				p = strings.Join(names, ", ") + " " + p
			}
			if tag := oscarTag(f); tag != "" {
				p += " `oscar:" + strconv.Quote(tag) + "`"
			}
			parts = append(parts, p)
		}
		return "struct{" + strings.Join(parts, "; ") + "}"
	}
	return types.ExprString(e)
}

func structFields(st *ast.StructType) []ImplField {
	out := []ImplField{}
	for _, f := range st.Fields.List {
		typ := typeString(f.Type)
		tag := oscarTag(f)
		if len(f.Names) == 0 {
			e := f.Type
			if star, ok := e.(*ast.StarExpr); ok {
				e = star.X
			}
			name := types.ExprString(e)
			if sel, ok := e.(*ast.SelectorExpr); ok {
				name = sel.Sel.Name
			}
			out = append(out, ImplField{Name: name, Type: typ, Tag: tag})
		}
		for _, n := range f.Names {
			out = append(out, ImplField{Name: n.Name, Type: typ, Tag: tag})
		}
	}
	return out
}

// snacStruct reads a name SNAC_0x<fg>_0x<type>_<Name>.
func snacStruct(name string) (id, rest string, ok bool) {
	parts := strings.SplitN(name, "_", 4)
	if len(parts) != 4 || parts[0] != "SNAC" {
		return "", "", false
	}
	fg, err1 := strconv.ParseUint(parts[1], 0, 16)
	sub, err2 := strconv.ParseUint(parts[2], 0, 16)
	if err1 != nil || err2 != nil {
		return "", "", false
	}
	return snacID(fg, sub), parts[3], true
}

func snacRecords(s *Source) map[string]ImplRecord {
	recs := map[string]ImplRecord{}
	for _, fg := range s.foodGroups() {
		v := hex4(s.value(fg))
		recs[v] = ImplRecord{State: "named", Constant: fg, Value: v}
	}

	constants, fgOf := s.subGroups()
	s.addBlockConstants(constants, fgOf)
	name := func(id, c string) {
		if _, ok := constants[id]; !ok {
			constants[id] = c
		}
	}
	handled := map[string]string{}
	for _, r := range append(s.handlerRoutes(), s.serverRoutes()...) {
		id := snacID(s.value(r.fg), s.value(r.sub))
		name(id, r.sub)
		if _, ok := handled[id]; !ok {
			handled[id] = r.handler
		}
	}
	sent := map[string]bool{}
	frames, anyErr := s.sentFrames(fgOf)
	for _, r := range frames {
		id := snacID(s.value(r.fg), s.value(r.sub))
		name(id, r.sub)
		sent[id] = true
	}

	candidates := map[string][]string{}
	for _, n := range s.Order {
		if id, _, ok := snacStruct(n); ok {
			candidates[id] = append(candidates[id], n)
		}
	}

	ids := map[string]bool{}
	for id := range constants {
		ids[id] = true
	}
	for id := range candidates {
		ids[id] = true
	}
	for id := range ids {
		if anyErr && strings.HasSuffix(id, "/0001") {
			sent[id] = true
		}
		r := ImplRecord{State: "defined"}
		if h, ok := handled[id]; ok {
			r.State, r.Handler = "handled", h
		} else if sent[id] {
			r.State = "sent"
		}
		if c, ok := constants[id]; ok {
			r.Constant, r.Value = c, hex4(s.value(c))
		}
		if list := candidates[id]; len(list) > 0 {
			n := pickStruct(list, constants[id])
			r.Struct, r.Fields = n, structFields(s.Structs[n])
		}
		recs[id] = r
	}
	return recs
}

// pickStruct takes the first struct whose name ends the constant, else the first struct.
func pickStruct(list []string, constant string) string {
	for _, n := range list {
		if _, rest, _ := snacStruct(n); constant != "" && strings.HasSuffix(constant, rest) {
			return n
		}
	}
	return list[0]
}

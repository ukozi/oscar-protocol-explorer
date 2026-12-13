package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const serverPath = "github.com/mk6i/open-oscar-server"

// Source holds the parsed server files that the generator reads.
type Source struct {
	Wire      []*ast.File
	FoodGroup []*ast.File
	Oscar     map[string]*ast.File // server/oscar, by file name

	Consts  map[string]uint64 // wire constants with an integer literal value
	Structs map[string]*ast.StructType
	Order   []string // wire struct names in source order
}

type module struct{ Dir, Version string }

// serverModule finds the server module that go.mod requires.
func serverModule() (module, error) {
	out, err := exec.Command("go", "list", "-m", "-json", serverPath).Output()
	if err != nil {
		return module{}, fmt.Errorf("go list -m %s: %w", serverPath, err)
	}
	var m module
	if err := json.Unmarshal(out, &m); err != nil {
		return module{}, err
	}
	if m.Dir == "" {
		return module{}, fmt.Errorf("go list -m %s: no module directory", serverPath)
	}
	return m, nil
}

// parseDir parses the Go files of a directory, tests excluded, in name order.
func parseDir(fset *token.FileSet, dir string) (map[string]*ast.File, []*ast.File, error) {
	names, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		return nil, nil, err
	}
	sort.Strings(names)
	byName := map[string]*ast.File{}
	var list []*ast.File
	for _, n := range names {
		if strings.HasSuffix(n, "_test.go") {
			continue
		}
		f, err := parser.ParseFile(fset, n, nil, parser.SkipObjectResolution)
		if err != nil {
			return nil, nil, err
		}
		byName[filepath.Base(n)] = f
		list = append(list, f)
	}
	if len(list) == 0 {
		return nil, nil, fmt.Errorf("%s: no Go files", dir)
	}
	return byName, list, nil
}

func loadSource(dir string) (*Source, error) {
	fset := token.NewFileSet()
	s := &Source{Consts: map[string]uint64{}, Structs: map[string]*ast.StructType{}}
	var err error
	if _, s.Wire, err = parseDir(fset, filepath.Join(dir, "wire")); err != nil {
		return nil, err
	}
	if _, s.FoodGroup, err = parseDir(fset, filepath.Join(dir, "foodgroup")); err != nil {
		return nil, err
	}
	if s.Oscar, _, err = parseDir(fset, filepath.Join(dir, "server", "oscar")); err != nil {
		return nil, err
	}
	for _, name := range []string{"handler.go", "server.go"} {
		if s.Oscar[name] == nil {
			return nil, fmt.Errorf("server/oscar/%s: not found", name)
		}
	}
	for _, f := range s.Wire {
		for _, d := range f.Decls {
			g, ok := d.(*ast.GenDecl)
			if !ok {
				continue
			}
			for _, spec := range g.Specs {
				switch sp := spec.(type) {
				case *ast.ValueSpec:
					if g.Tok == token.CONST {
						addConsts(s.Consts, sp)
					}
				case *ast.TypeSpec:
					if st, ok := sp.Type.(*ast.StructType); ok {
						s.Structs[sp.Name.Name] = st
						s.Order = append(s.Order, sp.Name.Name)
					}
				}
			}
		}
	}
	return s, nil
}

func addConsts(out map[string]uint64, sp *ast.ValueSpec) {
	for i, n := range sp.Names {
		if i >= len(sp.Values) {
			continue
		}
		lit, ok := sp.Values[i].(*ast.BasicLit)
		if !ok || lit.Kind != token.INT {
			continue
		}
		if v, err := strconv.ParseUint(lit.Value, 0, 64); err == nil {
			out[n.Name] = v
		}
	}
}

// constBlocks lists the names of each const block of wire, in source order.
func (s *Source) constBlocks() [][]string {
	var out [][]string
	for _, f := range s.Wire {
		for _, d := range f.Decls {
			g, ok := d.(*ast.GenDecl)
			if !ok || g.Tok != token.CONST {
				continue
			}
			var names []string
			for _, spec := range g.Specs {
				for _, n := range spec.(*ast.ValueSpec).Names {
					names = append(names, n.Name)
				}
			}
			out = append(out, names)
		}
	}
	return out
}

// mapLiteral finds the composite literal of a package-level var of wire.
func (s *Source) mapLiteral(name string) *ast.CompositeLit {
	for _, f := range s.Wire {
		for _, d := range f.Decls {
			g, ok := d.(*ast.GenDecl)
			if !ok || g.Tok != token.VAR {
				continue
			}
			for _, spec := range g.Specs {
				vs := spec.(*ast.ValueSpec)
				for i, n := range vs.Names {
					if n.Name == name && i < len(vs.Values) {
						if cl, ok := vs.Values[i].(*ast.CompositeLit); ok {
							return cl
						}
					}
				}
			}
		}
	}
	return nil
}

func (s *Source) value(name string) uint64 {
	v, ok := s.Consts[name]
	if !ok {
		panic(fmt.Sprintf("wire.%s: value is not an integer literal", name))
	}
	return v
}

// wireName gives X for the expression wire.X, else "".
func wireName(e ast.Expr) string {
	sel, ok := e.(*ast.SelectorExpr)
	if !ok {
		return ""
	}
	if id, ok := sel.X.(*ast.Ident); ok && id.Name == "wire" {
		return sel.Sel.Name
	}
	return ""
}

// fieldOf gives F for the expression x.F, else "".
func fieldOf(e ast.Expr) string {
	if sel, ok := e.(*ast.SelectorExpr); ok {
		return sel.Sel.Name
	}
	return ""
}

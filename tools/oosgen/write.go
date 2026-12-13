package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

const implementation = "open-oscar-server"

// Field order follows schema/implementation.schema.json.
type ImplField struct {
	Name string `json:"name"`
	Type string `json:"type"`
	Tag  string `json:"tag,omitempty"`
}

type ImplRecord struct {
	State    string      `json:"state"`
	Constant string      `json:"constant,omitempty"`
	Value    string      `json:"value,omitempty"`
	Struct   string      `json:"struct,omitempty"`
	Handler  string      `json:"handler,omitempty"`
	Fields   []ImplField `json:"fields,omitzero"`
	Example  *Example    `json:"example,omitempty"`
}

type Example struct {
	Title     string    `json:"title"`
	Note      *string   `json:"note"`
	BuiltFrom string    `json:"builtFrom"`
	Bytes     []string  `json:"bytes"`
	Segments  []Segment `json:"segments"`
}

type Segment struct {
	Offset int     `json:"offset"`
	Length int     `json:"length"`
	Layer  int     `json:"layer"`
	Label  string  `json:"label"`
	Value  string  `json:"value"`
	Place  *string `json:"place"`
}

type implFile struct {
	Implementation string                `json:"implementation"`
	Places         map[string]ImplRecord `json:"places"`
}

// writeImplFiles writes one file per group key under implementations/open-oscar-server.
func writeImplFiles(dir string, recs map[string]ImplRecord) error {
	files := map[string]map[string]ImplRecord{}
	for id, r := range recs {
		key, _, _ := strings.Cut(id, "/")
		if files[key] == nil {
			files[key] = map[string]ImplRecord{}
		}
		files[key][id] = r
	}
	out := filepath.Join(dir, "implementations", implementation)
	if err := os.MkdirAll(out, 0o755); err != nil {
		return err
	}
	for key, places := range files {
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", "  ")
		if err := enc.Encode(implFile{Implementation: implementation, Places: places}); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(out, key+".json"), buf.Bytes(), 0o644); err != nil {
			return err
		}
	}
	return nil
}

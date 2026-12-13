package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// ConstantMap tells which places hold the tags of the constants with a prefix. A prefix can be a full constant name.
type ConstantMap struct {
	Prefix string   `json:"prefix"`
	Under  []string `json:"under"`
}

// loadConstantMaps reads the maps of this implementation from the notes files, in file name order.
func loadConstantMaps(catalog string) ([]ConstantMap, error) {
	names, err := filepath.Glob(filepath.Join(catalog, "notes", "*.json"))
	if err != nil {
		return nil, err
	}
	sort.Strings(names)
	var out []ConstantMap
	for _, n := range names {
		raw, err := os.ReadFile(n)
		if err != nil {
			return nil, err
		}
		var f struct {
			Constants map[string][]ConstantMap `json:"constants"`
		}
		if err := json.Unmarshal(raw, &f); err != nil {
			return nil, fmt.Errorf("notes/%s: %w", filepath.Base(n), err)
		}
		out = append(out, f.Constants[implementation]...)
	}
	return out, nil
}

// allRecords gives every record that the generator writes.
func allRecords(s *Source, maps []ConstantMap) (map[string]ImplRecord, error) {
	recs := snacRecords(s)
	for _, add := range []func(*Source) map[string]ImplRecord{typeRecords, variantRecords, frameRecords} {
		for id, r := range add(s) {
			recs[id] = r
		}
	}
	tlvs, err := tlvRecords(s, recs, maps)
	if err != nil {
		return nil, err
	}
	for id, r := range tlvs {
		recs[id] = r
	}
	return recs, nil
}

// tlvRecords names the tags below each mapped place. A constant that a record already uses is not a tag.
// When two constants have the same value, the first in source order names the tag.
func tlvRecords(s *Source, places map[string]ImplRecord, maps []ConstantMap) (map[string]ImplRecord, error) {
	taken := map[string]bool{}
	for _, r := range places {
		taken[r.Constant] = true
	}
	out := map[string]ImplRecord{}
	for _, m := range maps {
		if len(m.Under) == 0 {
			return nil, fmt.Errorf("constants: prefix %s: no place in under", m.Prefix)
		}
		for _, u := range m.Under {
			if _, ok := places[u]; !ok {
				return nil, fmt.Errorf("constants: prefix %s: %s is not a place of %s", m.Prefix, u, implementation)
			}
		}
		found := false
		for _, block := range s.constBlocks() {
			for _, c := range block {
				if !strings.HasPrefix(c, m.Prefix) || taken[c] {
					continue
				}
				found = true
				v := hex4(s.value(c))
				for _, u := range m.Under {
					id := u + "/" + v
					if _, ok := out[id]; !ok {
						out[id] = ImplRecord{State: "named", Constant: c, Value: v}
					}
				}
			}
		}
		if !found {
			return nil, fmt.Errorf("constants: prefix %s: no constant has it", m.Prefix)
		}
	}
	return out, nil
}

// Command oosgen writes Open OSCAR Server's records into the catalog.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

func main() {
	if len(os.Args) != 3 || os.Args[1] != "generate" {
		fmt.Fprintln(os.Stderr, "usage: oosgen generate <catalog dir>")
		os.Exit(2)
	}
	if err := generate(os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, "oosgen:", err)
		os.Exit(1)
	}
}

func generate(catalog string) error {
	mod, err := serverModule()
	if err != nil {
		return err
	}
	if err := checkVersion(catalog, mod.Version); err != nil {
		return err
	}
	maps, err := loadConstantMaps(catalog)
	if err != nil {
		return err
	}
	s, err := loadSource(mod.Dir)
	if err != nil {
		return err
	}
	recs, err := allRecords(s, maps)
	if err != nil {
		return err
	}
	return writeImplFiles(catalog, recs)
}

// checkVersion compares the version in go.mod with the one in manifest.json.
func checkVersion(catalog, version string) error {
	raw, err := os.ReadFile(filepath.Join(catalog, "manifest.json"))
	if err != nil {
		return err
	}
	var m struct {
		Implementations map[string]struct{ Version string } `json:"implementations"`
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		return fmt.Errorf("manifest.json: %w", err)
	}
	if got := m.Implementations[implementation].Version; got != version {
		return fmt.Errorf("manifest.json has %s %q, go.mod has %q", implementation, got, version)
	}
	return nil
}

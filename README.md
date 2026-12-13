# oscar-protocol-explorer

A catalog of the OSCAR protocol in JSON. For each food group, SNAC, TLV, shared type and frame, it records what three protocol documents say, what Open OSCAR Server does, and a short summary in the catalog's own words. `npm run build` merges the layers into one file, `dist/catalog.json`.

## Layout

The data is in `catalog/`. Each layer has one file per food group, keyed by place id.

| Path | Holds | Written by |
|---|---|---|
| `catalog/manifest.json` | The sources and implementations, with the archive capture of each page that was read | Importers, by hand |
| `catalog/sources/aol/` | The records of AOL's document | Importer, then pull requests |
| `catalog/sources/iserverd/` | The records of the IServerd pages | Importer, then pull requests |
| `catalog/sources/nina/` | The records of the NINA wiki | Importer, then pull requests |
| `catalog/implementations/open-oscar-server/` | What Open OSCAR Server does at the pinned release | Generator only |
| `catalog/notes/` | Summaries, review marks, example values, constant maps, shared types and corrections | Pull requests |

A source record holds names, numbers, directions, field lists and links. It holds no text copied from the source.

`schema/` has a JSON Schema for each kind of file and for the merged catalog. `tools/src/` has the importers, the check and the build. `tools/oosgen/` has the generator, which reads the server's Go source with the Go parser and encodes the examples with the server's own encoder.

## Place ids

A place id is a path. Number segments are four uppercase hex digits.

- `oscar` is the root.
- `0004` is a food group, `0004/0006` a SNAC, `0004/0006/0002` a TLV of that SNAC.
- `types/user-info` is a type that several SNACs share, and `types/user-info/0001` a TLV of it.
- `frames/flap-signon` is a FLAP frame.
- `0015/0002/meta-07D0-04B2` is a variant: a layout of a SNAC that a field value selects.

## Sources

| Source | Where it lives |
|---|---|
| AOL, "OSCAR Protocol" (2008) | `http://dev.aol.com/aim/oscar/`, read from the Internet Archive |
| IServerd, "OSCAR protocol pages", Aleksandr Shutko (2005) | `http://iserverd.khstu.ru/oscar/`, read from the Internet Archive |
| NINA wiki, OSCAR protocol (2024) | `https://wiki.nina.chat/wiki/Protocols/OSCAR`, read from the Internet Archive |
| Open OSCAR Server | `https://github.com/mk6i/open-oscar-server`, release v0.25.0 |

`catalog/manifest.json` gives the archive capture of every page.

## Commands

Node 22 and npm. Go only for the generator; `tools/oosgen/go.mod` names the Go version, and Go downloads it.

| Command | Does |
|---|---|
| `npm ci` | Installs the tools |
| `npm test` | Runs the tests of the tools |
| `npm run check` | Checks every file against its schema, every place id, every example and every reference |
| `npm run check -- --base <dir>` | Also fails when a place or a source record in `<dir>` is gone and `notes` does not list it as removed |
| `npm run generate` | Writes Open OSCAR Server's records and examples from the pinned release |
| `npm run check:generated` | Fails when a generated file differs from a fresh run of the generator |
| `npm run build` | Merges the layers into `dist/catalog.json` |
| `npm run import -- <aol\|iserverd\|nina>` | Imports a source into `.cache/out` and prints the difference. Add `--write` to replace the files in `catalog/` |

## License

MIT. See `LICENSE`. The documents belong to their authors. The catalog records facts about them and links to them.

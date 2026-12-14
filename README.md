# oscar-protocol-explorer

Documentation and notes for each food group, SNAC, TLV, shared type and frame in the OSCAR protocol, wherever documentation could be found. Each entry also shows its implementation status in Open OSCAR Server (OOS) and a short summary. `npm run build` merges everything into `dist/catalog.json`.

## Layout

Everything is in `catalog/`, with one file per food group in each folder.

| Path | What's in it | Who edits it |
|---|---|---|
| `catalog/manifest.json` | The sources and implementations, with the archived copy of each page | Importers and hand edits |
| `catalog/sources/aol/` | What AOL's documentation says | Importer, then pull requests |
| `catalog/sources/iserverd/` | What the IServerd pages say | Importer, then pull requests |
| `catalog/sources/nina/` | What the NINA wiki says | Importer, then pull requests |
| `catalog/implementations/open-oscar-server/` | What OOS does at the pinned release | Generated, don't edit by hand |
| `catalog/notes/` | Titles, summaries, review marks, example values, constant maps, shared types and corrections | Pull requests |

Source records keep names, numbers, directions, field lists and links. No text is copied from the sources.

`schema/` has a JSON Schema for each kind of file and for the merged catalog. `tools/src/` has the importers, the checks and the build. `tools/oosgen/` is the OOS generator: it reads the server's Go source and encodes the examples with the server's own encoder.

## Place ids

Every entry has an id shaped like a path, with numbers written as four uppercase hex digits.

- `oscar` is the root.
- `0004` is a food group, `0004/0006` a SNAC in it, `0004/0006/0002` a TLV in that SNAC.
- `types/user-info` is a type several SNACs share, and `types/user-info/0001` one of its TLVs.
- `frames/flap-signon` is a FLAP frame.
- `0015/0002/meta-07D0-04B2` is a variant, a different layout of a SNAC picked by a field value.

## Sources

| Source | Address |
|---|---|
| AOL, "OSCAR Protocol" (2008) | `http://dev.aol.com/aim/oscar/` |
| IServerd, "OSCAR protocol pages", Aleksandr Shutko (2005) | `http://iserverd.khstu.ru/oscar/` |
| NINA wiki, OSCAR protocol (2024) | `https://wiki.nina.chat/wiki/Protocols/OSCAR` |
| Open OSCAR Server | `https://github.com/mk6i/open-oscar-server`, release v0.25.0 |

The three documents were read from the Internet Archive. `catalog/manifest.json` links the capture of every page.

## Commands

You need Node 22 and npm. Go is only needed for the generator. `tools/oosgen/go.mod` names the version, and Go downloads it for you.

| Command | What it does |
|---|---|
| `npm ci` | Installs the tools |
| `npm test` | Runs the tool tests |
| `npm run check` | Checks every file against its schema, plus every id, example and reference |
| `npm run check -- --base <dir>` | The same, and also fails if an entry or source record in `<dir>` is gone without a removal note in `notes` |
| `npm run generate` | Regenerates the OOS records and examples from the pinned release |
| `npm run check:generated` | Fails if a generated file doesn't match a fresh run |
| `npm run build` | Builds `dist/catalog.json` |
| `npm run import -- <aol\|iserverd\|nina>` | Imports a source into `.cache/out` and shows what changed. Add `--write` to update `catalog/` |

## License

MIT, see `LICENSE`. The documents belong to their authors. This catalog records facts about them and links to them.

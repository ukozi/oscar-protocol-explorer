# Contributing

Pull requests are welcome. Each one runs the tests, the check against the base branch, the check of the generated files and the build.

## What a record holds

A source record holds facts and links: names, numbers, directions, field names, types and sizes, TLV tags, the page URL and its archive capture. It holds no text copied from the document. If a document says something worth keeping, write it in your own words in `catalog/notes/` and add a `cites` entry that names the source.

To correct a source record, edit its file. A later run of the importer shows its changes as a difference and does not replace `catalog/` unless it runs with `--write`.

To remove a place or a source record, list its id and the reason in `removed` in the notes file. The check fails when a place is gone without that entry.

## Another server

To record what another server or a fork does:

1. Add an entry to `implementations` in `catalog/manifest.json`, with a name, a `url` to the release or commit that proves the states, the version, and `"generated": false`.
2. Add `catalog/implementations/<id>/<food group>.json` files with a record for each place that the server handles, sends or defines.
3. Run `npm run check` and `npm run build`.

## A new release of Open OSCAR Server

1. In `tools/oosgen`, run `go get github.com/mk6i/open-oscar-server@<version>` and `go mod tidy`.
2. Set the same version in `catalog/manifest.json`.
3. Run `(cd tools/oosgen && go run . registry)` to update the struct registry, then `npm run generate`.
4. Read the difference and commit it. Do not edit generated files by hand.

## Summaries

- One or two plain sentences, in the present tense, that say what the place does.
- Your own words. When a sentence restates a fact from one document, add a `cites` entry for it.
- No opinion about a client or a server.

## Review marks

A review mark says how much of a SNAC Open OSCAR Server does, measured against what the documents describe for it: `complete`, `partial`, `stub` or `not reviewed`. The reason is a fact read from the handler, such as "Handles channels 1, 2 and 4.", never a verdict. Mark a SNAC that the server sends only after you read the code that builds it.

## Examples

An example sets values in `catalog/notes/`; the generator encodes them with the server's encoder. Use made-up names and text, and keep the packet at 96 bytes or less where you can.

## Before you open a pull request

```sh
npm test
npm run check
npm run check:generated
npm run build
```

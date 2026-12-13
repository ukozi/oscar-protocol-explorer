# Contributing

Pull requests are welcome. Each one runs the tests, the checks and the build. The checks also compare it with the base branch and with a fresh run of the generator.

## Source records

Source records keep facts and links: names, numbers, directions, field names, types and sizes, TLV tags, the page URL and its archived copy. Don't copy text from the documents. If a document says something worth keeping, put it in your own words in `catalog/notes/` and add a `cites` entry naming the source.

To fix a source record, edit its file. The importer won't overwrite your change: a later run shows it as a difference and only touches `catalog/` with `--write`.

To remove an entry or a source record, add its id and the reason to `removed` in the notes file. The check fails if something disappears without one.

## Adding another server

To record what another server or a fork does:

1. Add it to `implementations` in `catalog/manifest.json` with a name, a `url` to the release or commit the states come from, the version, and `"generated": false`.
2. Add `catalog/implementations/<id>/<food group>.json` files, with a record for each entry the server handles, sends or defines.
3. Run `npm run check` and `npm run build`.

## Updating to a new OOS release

1. In `tools/oosgen`, run `go get github.com/mk6i/open-oscar-server@<version>` and `go mod tidy`.
2. Put the same version in `catalog/manifest.json`.
3. Run `(cd tools/oosgen && go run . registry)` to update the struct registry, then `npm run generate`.
4. Look over the changes and commit them. Don't edit generated files by hand.

## Summaries

- One or two plain sentences in the present tense about what the entry does.
- In your own words. If a sentence repeats a fact from one document, add a `cites` entry for it.
- No opinions about clients or servers.

## Review marks

A review mark says how much of a SNAC OOS implements, compared with what the documents describe: `complete`, `partial`, `stub` or `not reviewed`. The reason is a fact from the handler, like "Handles channels 1, 2 and 4.", not a judgment. Only mark a SNAC the server sends after reading the code that builds it.

## Examples

Example values go in `catalog/notes/`, and the generator encodes them with the server's own encoder. Use made-up names and text, and keep packets to 96 bytes or less when you can.

## Before opening a pull request

```sh
npm test
npm run check
npm run check:generated
npm run build
```

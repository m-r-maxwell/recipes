"""Check generated cookbook descriptions and canonical URLs (after a Hugo build)."""
import argparse
import json
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.values = {}
        self.canonicals = []

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        if tag == "meta":
            key = attr.get("name") or attr.get("property")
            if key:
                self.values[key] = attr.get("content", "")
        if tag == "link" and attr.get("rel") == "canonical":
            self.canonicals.append(attr.get("href", ""))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("public", type=Path, help="Hugo output directory")
    parser.add_argument("--url-prefix", default="/recipes/")
    args = parser.parse_args()
    items = json.loads((args.public / "index.json").read_text())
    descriptions = Counter()
    errors = []
    pages = [i for i in items if i["section"] in {"recipes", "snacks"}]
    if not pages:
        errors.append("No recipe or snack pages found in the search index.")
    for item in pages:
        url = item["url"]
        if not url.startswith(args.url_prefix):
            errors.append(f"{url}: expected URL prefix {args.url_prefix}")
            continue
        path = args.public / url.removeprefix(args.url_prefix) / "index.html"
        if not path.is_file():
            errors.append(f"{url}: missing published HTML")
            continue
        metadata = Metadata()
        metadata.feed(path.read_text())
        desc = metadata.values.get("description", "")
        if not desc or desc == "Meal Prep Recipes":
            errors.append(f"{url}: missing or generic description")
        if metadata.values.get("og:description") != desc:
            errors.append(f"{url}: Open Graph description differs")
        if len(metadata.canonicals) != 1 or not metadata.canonicals[0].endswith(url):
            errors.append(f"{url}: missing or mismatched canonical URL")
        descriptions[desc] += 1
    for desc, count in descriptions.items():
        if count > 1:
            errors.append(f"Duplicate description ({count} pages): {desc}")
    for error in errors:
        print(error)
    print(f"{len(pages)} recipe/snack pages, {len(errors)} metadata findings")
    return bool(errors)


if __name__ == "__main__":
    raise SystemExit(main())

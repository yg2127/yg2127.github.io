"""Check rendered post counters and GoatCounter tracking paths, without network access."""

import argparse
import json
import re
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit


class Elements(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.elements = []
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        self.elements.append((tag, dict(attrs)))


def rendered_path(root, html):
    route = html.relative_to(root).as_posix()
    if route == 'index.html':
        return '/'
    if route.endswith('/index.html'):
        return '/' + route[:-len('index.html')]
    return '/' + route


def check(root, production):
    root = root.resolve()
    errors = []
    posts = 0
    trackers = 0
    for html in root.rglob('*.html'):
        route = rendered_path(root, html)
        elements = Elements(html.read_text(encoding='utf-8')).elements
        markers = [attrs for _, attrs in elements if 'data-pageview-count' in attrs and 'data-page-path' in attrs]
        scripts = [attrs for tag, attrs in elements if tag == 'script']
        tracking = [attrs for attrs in scripts if 'data-goatcounter' in attrs]
        codes = [attrs['data-pageviews-code'] for _, attrs in elements if attrs.get('data-pageviews-code')]
        if len(tracking) > 1:
            errors.append(f'{route}: duplicate GoatCounter tracker')
        if tracking and not production:
            errors.append(f'{route}: development build must not track visits')

        if route.startswith('/stack/') and route != '/stack/':
            options = [attrs for tag, attrs in elements if tag == 'option' and attrs.get('value') == 'views']
            if len(options) != 1 or 'disabled' not in options[0]:
                errors.append(f'{route}: views sort must remain disabled until usable data is verified')
            if tracking:
                errors.append(f'{route}: Stack must not track as an article')

        if not markers or not any('article-views' in attrs.get('class', '').split() for attrs in markers):
            if tracking:
                errors.append(f'{route}: tracking outside an article')
            continue
        posts += 1
        if len(markers) != 1:
            errors.append(f'{route}: expected one article counter')
        for attrs in markers:
            if attrs.get('data-page-path') != route:
                errors.append(f'{route}: counter path {attrs.get("data-page-path")!r} differs from URL')
        if production and codes and not tracking:
            errors.append(f'{route}: configured production site must include a tracker')
        if not tracking:
            continue  # Empty site code or development build: no tracker expected.
        trackers += 1
        attrs = tracking[0]
        if attrs.get('src') != 'https://gc.zgo.at/count.js':
            errors.append(f'{route}: unexpected GoatCounter script URL')
        counter = urlsplit(attrs.get('data-goatcounter', ''))
        if not re.fullmatch(r'[a-z0-9-]+\.goatcounter\.com', counter.netloc, re.I) or counter.scheme != 'https' or counter.path != '/count':
            errors.append(f'{route}: expected hosted GoatCounter count endpoint')
        if codes and counter.netloc != f'{codes[0]}.goatcounter.com':
            errors.append(f'{route}: tracker site code differs from rendered configuration')
        try:
            settings = json.loads(attrs.get('data-goatcounter-settings', ''))
            tracked_path = settings['path']
        except (ValueError, KeyError, TypeError):
            errors.append(f'{route}: missing JSON tracker setting with explicit path')
            continue
        if unquote(tracked_path) != route:
            errors.append(f'{route}: tracking path {tracked_path!r} differs from URL')

    if errors:
        raise SystemExit('\n'.join(errors))
    print(f'OK: {posts} article paths; {trackers} production trackers; Stack views sorting disabled')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('site', nargs='?', type=Path, default=Path('_site'))
    environment = parser.add_mutually_exclusive_group(required=True)
    environment.add_argument('--production', action='store_true')
    environment.add_argument('--development', action='store_true')
    args = parser.parse_args()
    check(args.site, args.production)

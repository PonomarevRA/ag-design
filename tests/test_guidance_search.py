"""Check Russian and English guidance through the existing HTTP and MCP entry points."""

import asyncio
import json

from fastapi.testclient import TestClient

from ag_design.app import create_app
from ag_design.mcp_server import build_mcp


ORIGIN = 'http://127.0.0.1:8897'


def test_guidance_drills_down_without_changing_color_profiles(tmp_path, monkeypatch):
    """Match intent, show missing terms and open exact published sections and themes."""
    monkeypatch.setenv('AG_DESIGN_SEARCH_MODE', 'fts')
    app = create_app(tmp_path / 'data', library_dir=tmp_path / 'library')
    with TestClient(app, base_url=ORIGIN) as client:
        cases = [
            ('grids', 'колонки и вертикальный ритм для дашборда', ['columns', 'baseline']),
            ('grids', 'nested grids with inherited axes', ['nested-layout-grids']),
            ('grids', 'числовая проверка сетки по координатам', ['layout-grid-inspection']),
            ('colors', 'аналоговая палитра для базового цвета', ['color-palettes']),
            ('colors', 'тёмная тема для Code Atlas', ['atlas']),
            ('colors', 'categorical chart colors for color blindness', ['color-palettes']),
        ]
        before = client.get('/api/v1/profiles').json()
        for kind, query, expected in cases:
            response = client.get('/api/v1/reuse', params={'kind': kind, 'q': query})
            assert response.status_code == 200, response.json()
            result = response.json()
            assert result['searchMode'] == 'lexical'
            assert [item['id'] for item in result['items'][:len(expected)]] == expected
            item = result['items'][0]
            assert item['matchedTerms'] and item['reasons']
            chapter = item['refs']['sectionIds'][0]
            assert client.get(f'/api/v1/rule-sections/{chapter}').status_code == 200
        grid_query = cases[0][1]
        grids = client.get('/api/v1/layout-grids', params={'q': grid_query}).json()
        assert [item['id'] for item in grids['items'][:2]] == ['columns', 'baseline']
        assert 'vertical' in grids['items'][0]['unmatchedTerms']

        query = {'q': 'зелёная тема', 'kind': 'colors', 'tags': 'atlas'}
        profile, = client.get('/api/v1/reuse', params=query).json()['items']
        original = next(item for item in before['items'] if item['id'] == profile['id'])
        for mode in ('light', 'dark'):
            assert profile['refs']['roles'][mode]['accent'] == original[mode]['accent']
        assert client.get('/api/v1/profiles').json() == before
        for query in ('не использовать градиенты', 'цветовая схема огурчиков'):
            assert client.get('/api/v1/reuse', params={'kind': 'colors', 'q': query}).json()['items'] == []


def test_non_model_guidance_tools_share_exact_local_results(tmp_path):
    """Expose both search scopes to agents and keep exact contrast work distinct from CVD guidance."""
    app = create_app(tmp_path / 'data', library_dir=tmp_path / 'library')
    with TestClient(app, base_url=ORIGIN) as client:
        mcp = build_mcp(origin=ORIGIN, client=client)

        async def call(name, arguments):
            """Unwrap the FastMCP text result also returned over stdio."""
            result = await mcp.call_tool(name, arguments)
            blocks = result[0] if isinstance(result, tuple) else result
            return json.loads(blocks[0].text)

        async def run():
            """Check exact IDs, source chapter and named profile filtering."""
            grid = await call('design_find_reuse', {'kind': 'grids', 'query': 'grid-icon-generation'})
            assert grid['items'][0]['id'] == 'grid-icon-generation'
            color = await call('design_find_reuse', {'kind': 'colors', 'query': 'analogous'})
            assert color['items'][0]['refs']['sectionIds'] == ['color-palettes']
            profile = await call('design_profiles', {'query': 'green code atlas'})
            assert profile['items'][0]['id'] == 'atlas'
            route = await call('design_find_tools', {'query': 'цветовая схема для статусов'})
            assert route['items'][0]['name'] == 'design_color_scheme'
            limits = await call('design_find_tools', {'query': 'color blindness'})
            assert limits['items'][0]['name'] == 'design_rule_section'
            assert 'color-palettes' in limits['chapterIds']

        asyncio.run(run())

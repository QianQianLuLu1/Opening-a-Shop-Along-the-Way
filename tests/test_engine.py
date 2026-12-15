import json

import pytest
from pydantic import ValidationError

from scripts.verify_engine import verify
from server.engine import solve
from server.models import Network, Point, Settings
from server.sample import demo_network, refresh_demo


def test_reference_open_store_combinations():
    assert sum(verify(128)) == 128


def test_demo_is_reproducible_and_not_naive_ranking():
    net = demo_network()
    result = solve(net, Settings())
    assert (result['total'], result['existing'], result['checked']) == (35, 7, 33)
    assert result['best']['ids'] == ['B', 'C']
    assert result['best']['gain'] == result['best']['upper'] == 17
    assert result['baseline']['ids'] == ['A', 'B']
    assert result['baseline']['gain'] == 13
    assert [m['gain'] for m in result['methods']] == [16, 13, 17]
    assert [p['breakEven'] for p in result['finance'][1:3]] == [124, 127]
    assert result['second']['ids'] == ['B', 'H']
    assert solve(net, Settings(limit=120))['best']['ids'] == ['A', 'H']
    assert solve(net, Settings(limit=240))['best']['ids'] == ['A', 'C']
    assert solve(net, Settings(budget=30000))['best']['ids'] == ['B']
    assert solve(net, Settings(closed=['M2']))['best']['ids'] == ['A', 'C']
    assert solve(net, Settings(weights={'M1': 2}))['best']['ids'] == ['B', 'H']


def _tiny_network():
    def p(key):
        return Point(id=key, name=key, lat=30., lng=120., rent=1000)
    return Network(city='测试', area='测试', source='demo', exits=[p('M')],
                   offices=[p('O1'), p('O2'), p('O3'), p('O4'), p('O5')],
                   stores=[p('S')], candidates=[p('A')],
                   times={'M': {'S': 140, 'A': 280, 'O1': 900, 'O2': 900, 'O3': 900,
                                'O4': 901, 'O5': None},
                          'S': {'O1': 941, 'O2': 999, 'O3': None},
                          'A': {'O1': 800, 'O2': None, 'O3': 800}})


def test_coverage_bounds_are_conservative_for_missing_legs():
    result = solve(_tiny_network(), Settings())
    assert result['total'] == 3  # Includes direct times of exactly fifteen minutes.
    assert result['uncertain'] == 2
    assert result['best']['gain'] == 1
    assert result['best']['upper'] == 3
    assert result['best']['covered'] == ['M-O1']  # The inclusive threshold is 180s.
    assert result['routes'][1]['via']['A'] is None
    assert result['routes'][2]['unknown']
    json.dumps(result, allow_nan=False)


def test_overlaps_with_incumbents_do_not_count_as_new():
    net = _tiny_network()
    net.times['S']['O1'] = 940
    result = solve(net, Settings())
    assert result['existing'] == 1
    assert result['singles'][0]['overlap'] == 1
    assert not result['best']['ids']


def test_inconsistent_travel_times_are_not_free_shortcuts():
    net = _tiny_network()
    net.times['A']['O1'] = 500
    result = solve(net, Settings())
    assert result['routes'][0]['via']['A'] is None
    assert not result['best']['ids']
    net.times['A']['O1'] = 619  # 899 seconds via the candidate, 900 direct
    assert solve(net, Settings())['routes'][0]['via']['A'] == 0


@pytest.mark.parametrize('args', [
    {'closed': ['M1', 'M2', 'M3', 'M4']}, {'exclude': list('ABCDEFGH')},
    {'count': 0}, {'budget': 0}, {'weights': {f'M{i}': 0 for i in range(1, 5)}},
])
def test_no_recommendation_when_no_increment(args):
    result = solve(demo_network(), Settings(**args))
    assert result['best']['ids'] == result['baseline']['ids'] == []
    assert result['second'] is None
    assert not result['plans']
    json.dumps(result, allow_nan=False)


def test_talk_rent_threshold_matches_full_resolution():
    net = demo_network()
    for budget in (30000, 50000, 60000):
        for row in solve(net, Settings(budget=budget))['finance']:
            def chosen(rent):
                settings = Settings(budget=budget, rents={row['id']: rent})
                return row['id'] in solve(net, settings)['best']['ids']
            if row['threshold'] is None:
                assert not chosen(0)
            else:
                assert chosen(row['threshold'])
                assert not chosen(row['threshold'] + 1)


def test_nonpositive_contribution_returns_no_break_even():
    result = solve(demo_network(), Settings(price=8, variable=8))
    assert all(p['breakEven'] is None for p in result['finance'])
    assert all(p['base'] < 0 for p in result['finance'])


def test_fractional_currency_at_budget_and_break_even_boundaries():
    net = demo_network()
    result = solve(net, Settings(price=10.2, variable=10, days=30, fixed=60, rents={'A':0}))
    assert result['finance'][0]['breakEven'] == 10
    result = solve(net, Settings(budget=.30, rents={'A':.1, 'B':.2}))
    assert result['best']['ids'] == result['baseline']['ids'] == ['A', 'B']
    assert result['best']['rent'] == .30


def test_move_point_and_live_source_separation():
    net = demo_network()
    net.candidates[0].lng += .005
    moved = refresh_demo(net)
    assert moved.times['M2']['A'] != net.times['M2']['A']
    with pytest.raises(ValueError):
        refresh_demo(net.model_copy(update={'source': 'live'}))


def test_invalid_inputs_do_not_enter_optimizer():
    with pytest.raises(ValidationError):
        Settings(count=5)
    with pytest.raises(ValidationError):
        Settings(rents={'A': -1})
    with pytest.raises(ValidationError):
        Settings(weights={'M1': float('nan')})
    with pytest.raises(ValidationError):
        Network.model_validate({**demo_network().model_dump(), 'times': {'S': {'A': -1}}})

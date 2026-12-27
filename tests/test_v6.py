"""Extended cash is optional, exact to a cent and consistent across plan strategies."""
import pytest

from server.engine import solve
from server.models import Settings
from server.sample import demo_network

BASE = dict(renovation=60000, equipment=30000, franchise=10000, transfer=20000, deposit=30000,
            availability='available')
FULL = dict(BASE, stock=10000, prepaid=29000, reserve=20000, promotion=0)


def test_expanded_capital_boundary_excludes_incomplete_records():
    n = demo_network()
    s = Settings(business={'B': FULL, 'C': FULL, 'H': BASE},
                 limits={'maxCapital': 417999.99, 'fullCapital': True})
    r = solve(n, s)
    c = next(x for x in r['finance'] if x['id'] == 'C')
    assert (c['capital'], c['fullCash'], c['base'], c['payback'][1]) == (150000, 209000, 10000, 12)
    for row in (r['best'], r['balanced'], r['baseline'], *r['plans']):
        assert row['ids'] in [['B'], ['C']]
    s.limits.maxCapital = 418000
    assert solve(n, s)['best']['ids'] == ['B', 'C']
    s.limits.fullCapital = False
    s.limits.maxCapital = 300000
    assert solve(n, s)['best']['ids'] == ['B', 'C']


def test_marketing_is_an_expense_but_prepaid_rent_and_stock_are_not():
    r = solve(demo_network(), Settings(business={'C': dict(FULL, promotion=10000)}))
    c = next(x for x in r['finance'] if x['id']=='C')
    assert (c['investment'], c['fullCash'], c['payback'][1]) == (130000, 219000, 13)
    for key in ('stock','reserve','prepaid','promotion'):
        with pytest.raises(ValueError):
            Settings(business={'C': {key: -1}})

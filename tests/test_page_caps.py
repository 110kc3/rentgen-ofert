from scraper import gratka, main, morizon, olx, otodom


def test_otodom_has_its_own_higher_default_cap():
    assert main.page_cap(otodom, {}) == 300
    for mod in (gratka, morizon, olx):
        assert main.page_cap(mod, {}) == 200


def test_page_caps_are_overridden_independently():
    environ = {"RENTGEN_MAX_PAGES": "50", "RENTGEN_OTODOM_MAX_PAGES": "260"}

    assert main.page_cap(otodom, environ) == 260
    assert main.page_cap(gratka, environ) == 50


def test_an_explicit_general_cap_still_limits_a_quick_local_run():
    assert main.page_cap(otodom, {"RENTGEN_MAX_PAGES": "3"}) == 3

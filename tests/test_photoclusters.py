import random

import pytest

from scraper import normalize, photoclusters
from scraper.identity import compatible

THRESHOLD = normalize.PHOTO_THRESHOLD
TOWNS = [None, "", "Kraków", "krakow", "Tarnów"]
STREETS = [None, "Polna", "Polnej", "ul. Polna 3", "Polna 4", "Adama Asnyka", "Asnyka", "Lipowa"]
FLOORS = [None, 0, "parter", 1, "FIRST", 2]


def pairwise_reference(members):
    groups = normalize._union_twins([[member] for member in members])
    parent = list(range(len(groups)))

    def find(node):
        while parent[node] != node:
            node = parent[node]
        return node

    for i in range(len(groups)):
        for j in range(i + 1, len(groups)):
            left, right = find(i), find(j)
            if left == right:
                continue
            if (all(compatible(a, b) for a in groups[left] for b in groups[right])
                    and any(normalize.same_photos(a.get("phashes"), b.get("phashes"))
                            for a in groups[left] for b in groups[right])):
                parent[left] = right
                groups[right].extend(groups[left])
    return [group for i, group in enumerate(groups) if find(i) == i]


def changed_bits(rng, value, count):
    for bit in rng.sample(range(256), count):
        value ^= 1 << bit
    return value


def random_listings(rng, count):
    scenes = [rng.getrandbits(256) for _ in range(rng.randint(1, 6))]
    listings = []
    for number in range(count):
        photos = [changed_bits(rng, rng.choice(scenes), rng.choice([0, 0, 15, 20, 21, 30, 40, 41]))
                  for _ in range(rng.choice([0, 1, 1, 2, 5]))]
        listing = {"url": f"u{number}", "type": rng.choice(["flat", "flat", "house"]),
                   "locality": rng.choice(TOWNS), "street": rng.choice(STREETS),
                   "nr": rng.choice([None, None, "3", "4"]),
                   "rooms": rng.choice([None, 2, "2", True, 3]),
                   "floor": rng.choice(FLOORS), "phashes": photos}
        if rng.random() < 0.2:
            listing["_twin"] = f"gratka:{rng.randint(1, 4)}"
        listings.append(listing)
    return listings


def urls(groups):
    return [[member["url"] for member in group] for group in groups]


@pytest.mark.parametrize("seed", range(150))
def test_index_gives_the_same_groups_in_the_same_order_as_pairwise_comparison(seed):
    rng = random.Random(seed)
    listings = random_listings(rng, rng.randint(2, 45))
    assert urls(normalize._photo_clusters(listings)) == urls(pairwise_reference(listings))


def test_threshold_is_inclusive():
    at_limit, above_limit = (1 << THRESHOLD) - 1, (1 << (THRESHOLD + 1)) - 1
    listings = [{"url": "a", "phashes": [0]}, {"url": "b", "phashes": [at_limit]}]
    assert len(normalize._photo_clusters(listings)) == 1
    listings[1]["phashes"] = [above_limit]
    assert len(normalize._photo_clusters(listings)) == 2


def test_a_photo_shared_by_many_listings_does_not_repeat_identity_checks(monkeypatch):
    checks = []

    def counted(left, right):
        checks.append(1)
        return compatible(left, right)

    monkeypatch.setattr(photoclusters, "compatible", counted)
    monkeypatch.setattr(normalize, "compatible", counted)
    streets = ["Polna", "Lipowa", "Krakowska", "Ogrodowa", "Szkolna", "Leśna", "Słoneczna", "Kwiatowa"]
    listings = [{"url": f"u{i}", "type": "flat", "locality": "Kraków",
                 "street": streets[i % len(streets)], "phashes": [7]} for i in range(400)]
    assert sorted(map(len, normalize._photo_clusters(listings))) == [50] * len(streets)
    assert len(checks) <= len(streets) ** 2

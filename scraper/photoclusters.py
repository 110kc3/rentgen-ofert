from __future__ import annotations

from collections import defaultdict

from .identity import compatible

IDENTITY_FIELDS = ("type", "locality", "street", "nr", "rooms", "floor")

def _find(parent, node):
    while parent[node] != node:
        parent[node] = parent[parent[node]]
        node = parent[node]
    return node

def _group_hashes(group):
    return {h for member in group for h in (member.get("phashes") or [])}

def _near_hashes(hashes, threshold):
    ordered = list(hashes)
    near = {h: {h} for h in ordered}
    for position, left in enumerate(ordered):
        for right in ordered[position + 1:]:
            if (left ^ right).bit_count() <= threshold:
                near[left].add(right)
                near[right].add(left)
    return near

def _photo_components(hashes_by_group, near):
    parent = list(range(len(hashes_by_group)))
    first_holder = {}
    for position, hashes in enumerate(hashes_by_group):
        for h in hashes:
            holder = first_holder.setdefault(h, position)
            parent[_find(parent, position)] = _find(parent, holder)
    for h, holder in first_holder.items():
        for other in near[h]:
            parent[_find(parent, holder)] = _find(parent, first_holder[other])
    components = defaultdict(list)
    for position in range(len(hashes_by_group)):
        components[_find(parent, position)].append(position)
    return [component for component in components.values() if len(component) > 1]

def _bits(values, bit_of):
    mask = 0
    for value in values:
        mask |= 1 << bit_of[value]
    return mask

def _identity(member):
    return tuple(repr(member.get(field)) for field in IDENTITY_FIELDS)

def _identity_masks(groups):
    samples = {}
    for group in groups:
        for member in group:
            samples.setdefault(_identity(member), member)
    bit_of = {identity: bit for bit, identity in enumerate(samples)}
    conflicts = {
        identity: sum(1 << bit_of[other] for other, right in samples.items()
                      if not compatible(left, right))
        for identity, left in samples.items()
    }
    held, refused = [], []
    for group in groups:
        identities = {_identity(member) for member in group}
        held.append(_bits(identities, bit_of))
        refusal = 0
        for identity in identities:
            refusal |= conflicts[identity]
        refused.append(refusal)
    return held, refused

def _merge_component(component, groups, hashes_by_group, near, parent):
    members = [groups[position] for position in component]
    identities, refused = _identity_masks(members)
    component_hashes = set().union(*(hashes_by_group[p] for p in component))
    bit_of = {h: bit for bit, h in enumerate(component_hashes)}
    photos = [_bits(hashes_by_group[p], bit_of) for p in component]
    matching = [_bits(set().union(*(near[h] for h in hashes_by_group[p])), bit_of)
                for p in component]
    local = list(range(len(component)))
    for i in range(len(component)):
        for j in range(i + 1, len(component)):
            left, right = _find(local, i), _find(local, j)
            if (left == right or not matching[left] & photos[right]
                    or refused[left] & identities[right]):
                continue
            local[left] = right
            parent[component[left]] = component[right]
            members[right].extend(members[left])
            for masks in (identities, refused, photos, matching):
                masks[right] |= masks[left]

def merge_by_photos(groups, threshold):
    hashes_by_group = [_group_hashes(group) for group in groups]
    near = _near_hashes(dict.fromkeys(h for hashes in hashes_by_group for h in hashes),
                        threshold)
    parent = list(range(len(groups)))
    for component in _photo_components(hashes_by_group, near):
        _merge_component(component, groups, hashes_by_group, near, parent)
    return [group for position, group in enumerate(groups) if parent[position] == position]

import pytest

from app.deployments.ports import PortConflictError, PortRangeExhaustedError, allocate_port


def test_allocates_first_free_port():
    assert allocate_port(8100, 8199, occupied=set()) == 8100
    assert allocate_port(8100, 8199, occupied={8100, 8101}) == 8102


def test_range_exhausted():
    occupied = set(range(8100, 8200))
    with pytest.raises(PortRangeExhaustedError) as excinfo:
        allocate_port(8100, 8199, occupied=occupied)
    assert excinfo.value.port_min == 8100
    assert excinfo.value.port_max == 8199


def test_requested_port_free():
    assert allocate_port(8100, 8199, occupied={8100}, requested=9000) == 9000


def test_requested_port_conflicts():
    with pytest.raises(PortConflictError) as excinfo:
        allocate_port(8100, 8199, occupied={9000}, requested=9000)
    assert excinfo.value.port == 9000

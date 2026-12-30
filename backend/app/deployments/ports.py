class PortConflictError(Exception):
    def __init__(self, port: int) -> None:
        super().__init__(f"port {port} in use")
        self.port = port


class PortRangeExhaustedError(Exception):
    def __init__(self, port_min: int, port_max: int) -> None:
        super().__init__(f"no free port in {port_min}-{port_max}")
        self.port_min = port_min
        self.port_max = port_max


def allocate_port(
    port_min: int, port_max: int, occupied: set[int], requested: int | None = None
) -> int:
    if requested is not None:
        if requested in occupied:
            raise PortConflictError(requested)
        return requested
    for port in range(port_min, port_max + 1):
        if port not in occupied:
            return port
    raise PortRangeExhaustedError(port_min, port_max)

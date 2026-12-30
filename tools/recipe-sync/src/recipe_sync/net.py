import urllib.error
import urllib.request
from collections.abc import Callable, Mapping

HttpGet = Callable[[str, Mapping[str, str]], tuple[int, bytes]]


def urllib_get(url: str, headers: Mapping[str, str]) -> tuple[int, bytes]:
    request = urllib.request.Request(url, headers=dict(headers))
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()

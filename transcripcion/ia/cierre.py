"""Despedida estándar para la generación de informes."""

import re

DESPEDIDA = "Lo saluda atentamente."
_CIERRE = re.compile(r"(?<!\S)lo[ \t]+saluda[ \t]+(?:atte|atentamente)[ \t]*\.?\Z", re.IGNORECASE)


def normalizar_cierre(texto: str, *, agregar: bool = False) -> str:
    """Unifica la despedida final y, al generar, la añade si hay informe."""
    limpio = texto.rstrip()
    cierre = _CIERRE.search(limpio)
    if not cierre and (not agregar or not limpio):
        return texto
    while cierre:
        limpio = limpio[: cierre.start()].rstrip()
        cierre = _CIERRE.search(limpio)
    return f"{limpio}\n\n{DESPEDIDA}" if limpio else DESPEDIDA

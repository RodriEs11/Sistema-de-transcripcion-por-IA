"""Pruebas del borrado en bloque de estudios «para revisar» (#82): verificación de estado, permisos y bloqueos."""

import http.client
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
import wave

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ))

import servidor as S  # noqa: E402
from transcripcion import ajustes  # noqa: E402
from transcripcion.acceso import remoto as R  # noqa: E402
from transcripcion.acceso import usuarios as U  # noqa: E402
from transcripcion.base import registro as L  # noqa: E402
from transcripcion.casos.borrado import Borrado  # noqa: E402
from transcripcion.casos.repositorio import LOCAL, Casos  # noqa: E402
from transcripcion.procesamiento.estado import Procesamiento  # noqa: E402


def _wav(ruta, segundos=0.5):
    with wave.open(str(ruta), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"\x00\x00" * int(16000 * segundos))


def _crear_caso(datos, nuevos, informes, nombre, *, estado="listo", origen=None):
    _wav(nuevos / f"{nombre}.wav")
    if origen:
        (datos / f"{nombre}.origen.txt").write_text(origen, encoding="utf-8")
    if estado in ("listo", "revisado"):
        (datos / f"{nombre}.informe_ia.txt").write_text("ECOGRAFÍA\n\n-Normal.\n", encoding="utf-8")
    if estado == "revisado":
        (datos / f"{nombre}.final.txt").write_text("ECOGRAFÍA\n\n-Normal.\n", encoding="utf-8")
        (informes / f"{nombre}.docx").write_bytes(b"docx-ficticio")


class BorradoEstadoTest(unittest.TestCase):
    def setUp(self):
        (RAIZ / "respaldo").mkdir(exist_ok=True)
        tmp = tempfile.TemporaryDirectory(prefix="borrado_revisar_", dir=RAIZ / "respaldo")
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.datos = base / "datos"
        self.nuevos = base / "nuevos"
        self.informes = base / "informes"
        for d in (self.datos, self.nuevos, self.informes):
            d.mkdir()
        self.casos = Casos(self.datos, self.nuevos)
        self.proc = Procesamiento(self.casos)
        self.borrado = Borrado(self.casos, self.proc, self.informes, R)
        self.addCleanup(R.BLOQUEOS.clear)
        for p in (patch.object(L, "estado"), patch.object(L, "info"), patch.object(L, "ok"), patch.object(L, "aviso")):
            p.start()
            self.addCleanup(p.stop)

    def test_borra_solo_estudios_en_revisar_y_conserva_otras_etiquetas(self):
        _crear_caso(self.datos, self.nuevos, self.informes, "rev_ok", estado="listo")
        _crear_caso(self.datos, self.nuevos, self.informes, "ya_guardado", estado="revisado")
        _crear_caso(self.datos, self.nuevos, self.informes, "sin_procesar", estado="nuevo")
        _crear_caso(self.datos, self.nuevos, self.informes, "con_error", estado="listo")
        self.proc.poner_estado("con_error", "error", "fallo ficticio")
        _crear_caso(self.datos, self.nuevos, self.informes, "regenerando", estado="listo")
        self.proc.encolar("regenerando")

        self.assertIsNone(self.borrado.borrar_caso("rev_ok", LOCAL, False, solo_estado="listo"))
        self.assertFalse((self.nuevos / "rev_ok.wav").exists())
        self.assertFalse((self.datos / "rev_ok.informe_ia.txt").exists())

        err_rev = self.borrado.borrar_caso("ya_guardado", LOCAL, False, solo_estado="listo")
        self.assertEqual(err_rev, "Ya fue revisado y guardado.")
        self.assertTrue((self.datos / "ya_guardado.final.txt").exists())
        self.assertTrue((self.informes / "ya_guardado.docx").exists())

        err_nuevo = self.borrado.borrar_caso("sin_procesar", LOCAL, False, solo_estado="listo")
        self.assertEqual(err_nuevo, "Ya no tiene la etiqueta «para revisar».")
        self.assertTrue((self.nuevos / "sin_procesar.wav").exists())

        err_error = self.borrado.borrar_caso("con_error", LOCAL, False, solo_estado="listo")
        self.assertEqual(err_error, "Ya no tiene la etiqueta «para revisar».")
        self.assertTrue((self.datos / "con_error.informe_ia.txt").exists())

        err_cola = self.borrado.borrar_caso("regenerando", LOCAL, False, solo_estado="listo")
        self.assertEqual(err_cola, "Se está procesando ahora: esperá a que termine para borrarlo.")
        self.assertTrue((self.datos / "regenerando.informe_ia.txt").exists())

    def test_respeta_permisos_remotos_y_bloqueos(self):
        _crear_caso(self.datos, self.nuevos, self.informes, "propio", estado="listo", origen="info-01")
        _crear_caso(self.datos, self.nuevos, self.informes, "ajeno", estado="listo", origen="info-02")
        _crear_caso(self.datos, self.nuevos, self.informes, "bloqueado", estado="listo", origen="info-01")
        R.bloquear("bloqueado", "info-02")

        err_ajeno = self.borrado.borrar_caso("ajeno", "info-01", True, solo_estado="listo")
        self.assertEqual(err_ajeno, "Solo se pueden borrar los informes que llegaron desde esta PC.")
        self.assertTrue((self.nuevos / "ajeno.wav").exists())

        err_bloq = self.borrado.borrar_caso("bloqueado", "info-01", True, solo_estado="listo")
        self.assertEqual(err_bloq, "Lo está revisando info-02.")
        self.assertTrue((self.nuevos / "bloqueado.wav").exists())

        self.assertIsNone(self.borrado.borrar_caso("propio", "info-01", True, solo_estado="listo"))
        self.assertFalse((self.nuevos / "propio.wav").exists())

    def test_sin_filtro_sigue_borrando_cualquier_etiqueta_permitida(self):
        _crear_caso(self.datos, self.nuevos, self.informes, "uno_nuevo", estado="nuevo")
        self.assertIsNone(self.borrado.borrar_caso("uno_nuevo", LOCAL, False))
        self.assertFalse((self.nuevos / "uno_nuevo.wav").exists())


class BorradoHttpTest(unittest.TestCase):
    def setUp(self):
        (RAIZ / "respaldo").mkdir(exist_ok=True)
        tmp = tempfile.TemporaryDirectory(prefix="borrado_http_", dir=RAIZ / "respaldo")
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        aj = ajustes.para_pruebas(base)
        ajustes.preparar_carpetas(aj)
        self.addCleanup(S.configurar, S.configurar(aj))
        self.addCleanup(R.BLOQUEOS.clear)
        p_u = patch.object(U, "ARCH", base / "usuarios.json")
        p_u.start()
        self.addCleanup(p_u.stop)
        self.http = S.ThreadingHTTPServer(("127.0.0.1", 0), S.H)
        self.addCleanup(self.http.server_close)
        p_puerto = patch.object(S.SIS, "puerto", self.http.server_port)
        p_puerto.start()
        self.addCleanup(p_puerto.stop)
        hilo = threading.Thread(target=self.http.serve_forever, daemon=True)
        hilo.start()
        self.addCleanup(hilo.join, 2)
        self.addCleanup(self.http.shutdown)

    def pedir(self, ruta, cuerpo):
        c = http.client.HTTPConnection("127.0.0.1", self.http.server_port, timeout=10)
        try:
            c.request(
                "POST",
                ruta,
                body=json.dumps(cuerpo).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            r = c.getresponse()
            return r.status, json.loads(r.read().decode("utf-8"))
        finally:
            c.close()

    def test_api_borrar_valida_solo_estado_y_filtra_en_lote(self):
        st, d = self.pedir("/api/borrar", {"nombres": ["x"], "solo_estado": "cualquiera"})
        self.assertEqual(st, 400)
        self.assertIn("error", d)

        datos, nuevos, informes = S.SIS.datos, S.SIS.nuevos, S.SIS.informes
        _crear_caso(datos, nuevos, informes, "rev1", estado="listo")
        _crear_caso(datos, nuevos, informes, "rev2", estado="listo")
        _crear_caso(datos, nuevos, informes, "guardado", estado="revisado")
        _crear_caso(datos, nuevos, informes, "abierto", estado="listo")
        R.bloquear("abierto", "info-09")

        st, d = self.pedir(
            "/api/borrar",
            {"nombres": ["rev1", "rev2", "guardado", "abierto"], "solo_estado": "listo"},
        )
        self.assertEqual(st, 200)
        self.assertEqual(d["borrados"], ["rev1", "rev2"])
        fallidos = {f["nombre"]: f["error"] for f in d["fallidos"]}
        self.assertEqual(fallidos["guardado"], "Ya fue revisado y guardado.")
        self.assertEqual(fallidos["abierto"], "Lo está revisando info-09.")
        self.assertFalse((nuevos / "rev1.wav").exists())
        self.assertFalse((nuevos / "rev2.wav").exists())
        self.assertTrue((datos / "guardado.final.txt").exists())
        self.assertTrue((nuevos / "abierto.wav").exists())

        # Un único estudio que ya no está «para revisar» responde 409.
        st, d = self.pedir("/api/borrar", {"nombres": ["guardado"], "solo_estado": "listo"})
        self.assertEqual(st, 409)
        self.assertEqual(d["error"], "Ya fue revisado y guardado.")


if __name__ == "__main__":
    unittest.main()

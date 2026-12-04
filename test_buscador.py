"""El buscador de la web (worker/buscador.js) usa las mismas tiendas de cartas que la app.

    python -m unittest test_buscador
"""
import unittest

import scanner


class Tiendas(unittest.TestCase):
    def test_mismas_tiendas_en_el_worker(self):
        js = (scanner.BASE / "worker" / "buscador.js").read_text(encoding="utf-8")
        activas = [t for t in scanner.cargar_config()["tiendas_cartas"] if t.get("activa") is not False]
        for t in activas:
            self.assertIn(f"{{ nombre: '{t['nombre']}', tipo: '{t['tipo']}', url: '{t['url']}' }}", js)
        self.assertEqual(js.count("{ nombre: '"), len(activas))


if __name__ == "__main__":
    unittest.main()

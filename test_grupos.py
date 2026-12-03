"""Comparaciones de "Dónde comprar": nombres reales que antes se juntaban mal.

    python -m unittest test_grupos
"""
import unittest

import scanner

SETS = scanner.cargar_sets()


def clave(nombre):
    return scanner.grupo_de(nombre, SETS)[0]


class Grupos(unittest.TestCase):
    def distintos(self, a, b):
        self.assertIsNotNone(clave(a), a)
        self.assertNotEqual(clave(a), clave(b), f"{a!r} y {b!r}")

    def iguales(self, a, b):
        self.assertIsNotNone(clave(a), a)
        self.assertEqual(clave(a), clave(b), f"{a!r} y {b!r}")

    def test_contenido_al_azar_no_se_compara(self):
        self.assertIsNone(clave("Pack Sorpresa Pokémon 14 – 30th Anniversary + Delta Reign."))

    def test_varias_unidades_no_es_la_unidad(self):
        sobre = "TCG Megaevolutions Delta Reign - Booster Pack Español"
        self.distintos(sobre, "Delta Reign Pack X3 Booster en Español TCG")
        self.distintos("Pokemon TCG Perfect Order Sobre Ingles", "TCG Perfect Order Pack de 6 Sobres Ingles")
        self.distintos("Pokemon TCG Perfect Order Sobre Ingles",
                       "Pack Coleccionable 3un TCG Pokemón Mega Evolution Perfect Order Inglés")
        self.distintos("Pokemon TCG Sobre Journey Together Ingles C/u",
                       "TCG TRIPACK BOOSTER JOURNEY TOGETHER EN INGLES PRODUCTO SURTIDO")
        self.distintos("Pokemon TCG Lugia EX Special Collection Español",
                       "Pokemon TCG Lugia EX Special Español Box 6 unidades")
        self.distintos("Checklane Blister Pitch Black Ingles", "TCG Pitch Black 3 Pack Blister Ingles")

    def test_el_contenido_no_es_cantidad(self):
        self.iguales("Pokemon TCG Pitch Black Booster Bundle (6 ct.) (Español)",
                     "TCG BOOSTER BUNDLE PITCH BLACK EN ESPAÑOL")
        self.iguales("Cartas TCG - Sobre Delta Reign Booster 10 Cards Español",
                     "TCG Megaevolutions Delta Reign - Booster Pack Español")
        self.iguales("TCG Pitch Black Sleeved Booster Español",
                     "TCG PITCH BLACK SLEEVED BOOSTER EN ESPAÑOL - 1 SOBRE")

    def test_colecciones_distintas(self):
        self.distintos("TCG 30TH CELEBRATION MINI TINS EN ESPAÑOL SURTIDO",
                       "Pokemon TCG 30th Celebration Mini Tin Box Español")
        self.distintos("Cartas Coleccionables POKÉMON TCG Colección Premium Ditto 30 Aniversario Español",
                       "Tcg 30 Aniversario ULTRA PREMIUM COLLECTION Espeon UPC Dia en INGLES")
        self.distintos("Pokemon TCG Ascended Heroes Mega Gardevoir Premiun Poster Collection Español",
                       "TCG Ascended Heroes Mega Lucario Premiun Poster Collection en ESPAÑOL")

    def test_versiones_del_mismo_producto(self):
        self.distintos("Ultra Premium Collection 30th Celebration Espeon Ingles",
                       "Tcg 30 Aniversario ULTRA PREMIUM COLLECTION Umbreon UPC Noche en INGLES")
        self.distintos("Pokemon – 30th Celebration – Tech Sticker Collection – Lucario",
                       "TCG 30th celebration Tech Sticker Exeggutor Español")

    def test_idiomas_asiaticos(self):
        self.assertIsNone(clave("TCG Scarlet Violet Booster Box Korean"))
        self.distintos("TCG 151 Booster Box Japones", "TCG 151 Booster Box Korean")


if __name__ == "__main__":
    unittest.main()

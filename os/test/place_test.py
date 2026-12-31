#!/usr/bin/env python3
"""Tries the search for a country or a city (os/files/usr/lib/swarmos/place) without its window.

    python3 os/test/place_test.py
"""
import importlib.machinery
import importlib.util
import os
import sys
import unittest

PROGRAM = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../files/usr/lib/swarmos/place")
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("place", PROGRAM)
p = importlib.util.module_from_spec(importlib.util.spec_from_loader("place", loader))
loader.exec_module(p)
ALL = p.places()


def zones(typed):
    return [place.zone for place in p.search(ALL, typed)]


class Places(unittest.TestCase):
    def test_a_country_is_found_by_its_name_its_code_and_what_people_call_it(self):
        for typed in ("New Zealand", "new z", "nz", "Aotearoa", "  auckland "):
            self.assertEqual(zones(typed)[0], "Pacific/Auckland", typed)
        self.assertEqual(zones("new zealand")[:2], ["Pacific/Auckland", "Pacific/Chatham"])
        self.assertEqual(zones("england"), ["Europe/London"])
        self.assertIn("America/New_York", zones("usa"))

    def test_the_country_comes_before_a_place_that_only_sounds_like_it(self):
        self.assertEqual(zones("india")[0], "Asia/Kolkata")

    def test_accents_do_not_matter(self):
        self.assertEqual(zones("reunion"), ["Indian/Reunion"])
        self.assertEqual(zones("Réunion"), ["Indian/Reunion"])

    def test_what_is_no_place_finds_nothing(self):
        self.assertEqual(zones("qqqq"), [])

    def test_the_whole_list_has_every_country_and_no_puzzling_name(self):
        self.assertEqual(zones(""), [place.zone for place in ALL])
        self.assertEqual({place.country for place in ALL[:-1]}, {name for code, name in p.lines("iso3166.tab") if code not in ("BV", "HM")})
        self.assertEqual([zone for zone in zones("") if zone.startswith("Etc/")], ["Etc/UTC"])


if __name__ == "__main__":
    unittest.main()

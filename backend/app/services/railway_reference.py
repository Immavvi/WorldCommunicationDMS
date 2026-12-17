"""Indian Railways zone and division reference: abbreviations resolve to official names.

Static reference data used only to turn a short form found in an LOA (``N F``, ``CKP``,
``KIR``) into the full name before matching or creating Railway Master records. A short
form that is unknown or ambiguous is never guessed; callers fall back to the LOA text.
"""

import re
from typing import NamedTuple

# code, official name, extra short forms (spaced letters, long-name spellings)
ZONES: list[tuple[str, str, tuple[str, ...]]] = [
    ("CR", "Central Railway", ()),
    ("ER", "Eastern Railway", ()),
    ("ECR", "East Central Railway", ("E C", "EC")),
    ("ECOR", "East Coast Railway", ("E CO",)),
    ("NR", "Northern Railway", ()),
    ("NCR", "North Central Railway", ("N C", "NC")),
    ("NER", "North Eastern Railway", ("N E", "NE")),
    ("NFR", "Northeast Frontier Railway", ("N F", "NF", "North East Frontier", "NE Frontier")),
    ("NWR", "North Western Railway", ("N W", "NW")),
    ("SR", "Southern Railway", ()),
    ("SCR", "South Central Railway", ("S C", "SC")),
    ("SER", "South Eastern Railway", ("S E", "SE")),
    ("SECR", "South East Central Railway", ("S E C", "SEC")),
    ("SWR", "South Western Railway", ("S W", "SW")),
    ("WR", "Western Railway", ()),
    ("WCR", "West Central Railway", ("W C", "WC")),
    ("KRC", "Konkan Railway", ("KR", "Konkan Railway Corporation")),
    ("MRK", "Metro Railway Kolkata", ("Metro Railway", "Kolkata Metro", "Metro Rly")),
]

# zone code -> (division codes, official name). Several codes are separated by "/": the first is
# the Railway Board standard code (letter of 17.07.2023); the others are older or common forms.
DIVISIONS: dict[str, list[tuple[str | None, str]]] = {
    "CR": [("CSTM/BB/CSMT", "Mumbai"), ("BSL", "Bhusawal"), ("NGP", "Nagpur"), ("PUNE", "Pune"),
           ("SUR", "Solapur")],
    "ER": [("HWH", "Howrah"), ("SDAH", "Sealdah"), ("ASN", "Asansol"), ("MLDT", "Malda")],
    "ECR": [("DNR", "Danapur"), ("DHN", "Dhanbad"), ("DDU/MGS", "Pt. Deen Dayal Upadhyaya"),
            ("SPJ", "Samastipur"), ("SEE", "Sonpur")],
    "ECOR": [("KUR", "Khurda Road"), ("WAT", "Waltair"), ("SBP", "Sambalpur")],
    "NR": [("DLI/DU", "Delhi"), ("UMB", "Ambala"), ("FZR", "Firozpur"), ("LKO", "Lucknow"),
           ("MB", "Moradabad")],
    "NCR": [("PRYJ/ALD", "Prayagraj"), ("AGC/AGRA", "Agra"), ("JHS", "Jhansi")],
    "NER": [("IZN", "Izzatnagar"), ("LJN", "Lucknow"), ("BSB", "Varanasi")],
    "NFR": [("KIR", "Katihar"), ("APDJ", "Alipurduar"), ("RNY", "Rangiya"), ("LMG", "Lumding"),
            ("TSK", "Tinsukia")],
    "NWR": [("JP", "Jaipur"), ("AII/AM", "Ajmer"), ("BKN", "Bikaner"), ("JU", "Jodhpur")],
    "SR": [("MAS", "Chennai"), ("MDU", "Madurai"), ("SA", "Salem"), ("TPJ", "Tiruchirappalli"),
           ("PGT", "Palakkad"), ("TVC", "Thiruvananthapuram")],
    "SCR": [("SC", "Secunderabad"), ("HYB", "Hyderabad"), ("BZA", "Vijayawada"),
            ("GNT", "Guntur"), ("GTL", "Guntakal"), ("NED", "Nanded")],
    "SER": [("KGP", "Kharagpur"), ("ADRA", "Adra"), ("CKP", "Chakradharpur"), ("RNC", "Ranchi")],
    "SECR": [("BSP", "Bilaspur"), (None, "Raipur"), ("NAG/NGP", "Nagpur")],
    "SWR": [("UBL", "Hubballi"), ("SBC/BNC", "Bengaluru"), ("MYS", "Mysuru")],
    "WR": [("BCT", "Mumbai Central"), ("BRC", "Vadodara"), ("RTM", "Ratlam"),
           ("ADI", "Ahmedabad"), ("RJT", "Rajkot"), ("BVP/BVC", "Bhavnagar")],
    "WCR": [("JBP", "Jabalpur"), ("BPL", "Bhopal"), ("KOTA", "Kota")],
    "KRC": [("RN", "Ratnagiri"), ("KAWR", "Karwar")],
    "MRK": [],
}

# Former or alternative spellings of official names.
NAME_ALIASES: dict[str, str] = {
    "Palghat": "Palakkad",
    "Trivandrum": "Thiruvananthapuram",
    "Tiruchchirappalli": "Tiruchirappalli",
    "Trichy": "Tiruchirappalli",
    "Izzat Nagar": "Izzatnagar",
    "Mughalsarai": "Pt. Deen Dayal Upadhyaya",
    "Pt. Deendayal Upadhyaya": "Pt. Deen Dayal Upadhyaya",
    "Bangalore": "Bengaluru",
    "Hubli": "Hubballi",
    "Mysore": "Mysuru",
    "Allahabad": "Prayagraj",
    "Alipurduar Jn": "Alipurduar",
    "Khurda": "Khurda Road",
    "Madras": "Chennai",
    "Bombay": "Mumbai",
    "Bombay Central": "Mumbai Central",
}

_CLEAN = re.compile(r"\b(?:railways?|rly|division|divn|zone)\b|[^a-z0-9]")


class KnownZone(NamedTuple):
    code: str
    name: str
    aliases: list[str]


class KnownDivision(NamedTuple):
    code: str
    name: str
    zone_code: str


def _key(text: str) -> str:
    return _CLEAN.sub("", text.lower())


def known_zone(text: str | None) -> KnownZone | None:
    key = _key(text or "")
    if not key:
        return None
    for code, name, extras in ZONES:
        forms = {code, name, *extras, code[:-1] if code.endswith("R") and len(code) > 2 else code}
        if key in {_key(form) for form in forms}:
            short = [form for form in (code, *extras) if form != name]
            return KnownZone(code, name, [name, *short])
    return None


def known_division(text: str | None, zone_code: str | None = None) -> KnownDivision | None:
    key = _key(text or "")
    if not key:
        return None
    alias_target = {_key(old): new for old, new in NAME_ALIASES.items()}
    key_name = _key(alias_target.get(key, "")) or key
    hits = set()
    for zone, items in DIVISIONS.items():
        if zone_code is not None and zone != zone_code:
            continue
        for codes, name in items:
            forms = [code for code in (codes or "").split("/") if code]
            if key_name == _key(name) or key in {_key(code) for code in forms}:
                hits.add((zone, forms[0] if forms else None, name))
    if len(hits) != 1:
        return None  # unknown or ambiguous (e.g. NGP in two zones): never guess
    zone, code, name = next(iter(hits))
    return KnownDivision(code or re.sub(r"[^A-Z0-9]", "", name.upper())[:20], name, zone)

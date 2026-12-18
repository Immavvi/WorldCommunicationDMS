from decimal import ROUND_HALF_UP, Decimal

PAISE = Decimal("0.01")


def rupee_round_off(total: Decimal) -> Decimal:
    """The adjustment that takes a document total to the nearest whole rupee (halves go up)."""
    return (total.quantize(Decimal(1), rounding=ROUND_HALF_UP) - total).quantize(PAISE)

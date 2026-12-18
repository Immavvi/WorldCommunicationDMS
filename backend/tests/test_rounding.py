from decimal import Decimal

from app.services.rounding import rupee_round_off


def test_round_off_takes_the_total_to_the_nearest_rupee():
    assert rupee_round_off(Decimal("424.80")) == Decimal("0.20")
    assert rupee_round_off(Decimal("1415.86")) == Decimal("0.14")
    assert rupee_round_off(Decimal("501.49")) == Decimal("-0.49")
    assert rupee_round_off(Decimal("501.50")) == Decimal("0.50")  # halves go up
    assert rupee_round_off(Decimal("100.00")) == Decimal("0.00")

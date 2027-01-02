"""add counted_type to goals (which bookings fill a savings goal)

Revision ID: 0017_goal_counted_type
Revises: 0016_tx_client_op_id
Create Date: 2026-12-26

A savings goal used to count only the linked category's income. Whoever books
money put aside as an expense saw 0 % forever. ``goals.counted_type`` says
which side counts: ``'in'`` (the behaviour so far, kept for every existing
savings goal) or ``'out'``. A debt tracker is always paid down by expenses, so
its rows are set to ``'out'``.

``sa.inspect()`` guards make it tolerant of a half-applied run (MariaDB
auto-commits DDL), matching 0016; the UPDATE is idempotent by nature.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0017_goal_counted_type"
down_revision: Union[str, None] = "0016_tx_client_op_id"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "goals"
COL = "counted_type"


def _column_exists(bind) -> bool:
    insp = sa.inspect(bind)
    if not insp.has_table(TABLE):
        return False
    return any(c["name"] == COL for c in insp.get_columns(TABLE))


def upgrade() -> None:
    bind = op.get_bind()
    if not _column_exists(bind):
        op.add_column(
            TABLE,
            sa.Column(
                COL,
                sa.Enum("in", "out", name="goal_counted_type"),
                nullable=False,
                server_default="in",
            ),
        )
    op.execute("UPDATE goals SET counted_type = 'out' WHERE direction = 'pay_down'")


def downgrade() -> None:
    bind = op.get_bind()
    if _column_exists(bind):
        with op.batch_alter_table(TABLE) as batch:
            batch.drop_column(COL)

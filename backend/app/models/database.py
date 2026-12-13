from app.core.workspace import Scoped
from app.core.clock import utc_now
from datetime import datetime
from sqlalchemy import (
    inspect, Column, String, Float, Integer, DateTime, Text, Boolean, ForeignKey, text
)
from sqlalchemy.orm import declarative_base
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from app.core.config import settings

Base = declarative_base()


class AccountDB(Base):
    __tablename__ = "virtual_accounts"

    id = Column(String(36), primary_key=True)
    total_equity = Column(Float, nullable=False, default=500000.0)
    available_cash = Column(Float, nullable=False, default=500000.0)
    reserved_margin = Column(Float, nullable=False, default=0.0)
    currency = Column(String(10), default="INR")
    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)


class LedgerTransactionDB(Base):
    __tablename__ = "ledger_transactions"

    id = Column(String(36), primary_key=True)
    account_id = Column(String(36), ForeignKey("virtual_accounts.id"), nullable=False)
    tx_type = Column(String(32), nullable=False)
    amount = Column(Float, nullable=False)
    balance_after = Column(Float, nullable=False)
    idempotency_key = Column(String(64), unique=True, nullable=False, index=True)
    metadata_json = Column(Text, default="{}")
    created_at = Column(DateTime, default=utc_now, index=True)


class PositionDB(Base):
    __tablename__ = "positions"

    id = Column(String(36), primary_key=True)
    account_id = Column(String(36), ForeignKey("virtual_accounts.id"), nullable=False)
    instrument = Column(String(64), nullable=False, index=True)
    underlying = Column(String(32), nullable=False)
    direction = Column(String(16), nullable=False)
    quantity = Column(Integer, nullable=False)
    entry_price = Column(Float, nullable=False)
    current_price = Column(Float, nullable=False)
    stop_loss = Column(Float, nullable=False)
    take_profit = Column(Float, nullable=False)
    initial_stop_loss = Column(Float, nullable=True)
    marked_at = Column(DateTime, nullable=True)
    capital_allocated = Column(Float, nullable=False)
    unrealized_pnl = Column(Float, default=0.0)
    realized_pnl = Column(Float, default=0.0)
    total_fees = Column(Float, default=0.0)
    max_favorable_excursion = Column(Float, default=0.0)
    max_adverse_excursion = Column(Float, default=0.0)
    status = Column(String(16), default="OPEN", index=True)
    exit_reason = Column(String(128), nullable=True)
    opened_at = Column(DateTime, default=utc_now, index=True)
    closed_at = Column(DateTime, nullable=True)


class OrderDB(Base):
    __tablename__ = "orders"

    id = Column(String(36), primary_key=True)
    position_id = Column(String(36), nullable=True)
    decision_id = Column(String(36), nullable=True)
    instrument = Column(String(64), nullable=False, index=True)
    side = Column(String(16), nullable=False)
    order_type = Column(String(16), nullable=False)
    price = Column(Float, nullable=False)
    quantity = Column(Integer, nullable=False)
    status = Column(String(16), default="PENDING", index=True)
    slippage_paid = Column(Float, default=0.0)
    fee_incurred = Column(Float, default=0.0)
    rejection_reason = Column(String(256), nullable=True)
    submitted_at = Column(DateTime, default=utc_now, index=True)
    executed_at = Column(DateTime, nullable=True)


class DecisionDB(Base):
    __tablename__ = "decisions"

    id = Column(String(36), primary_key=True)
    timestamp = Column(DateTime, default=utc_now, index=True)
    instrument = Column(String(64), nullable=False, index=True)
    action = Column(String(32), nullable=False)
    raw_confidence = Column(Float, nullable=False)
    calibrated_probability = Column(Float, nullable=False)
    expected_value_r = Column(Float, nullable=False)
    regime = Column(String(32), nullable=False)
    features_json = Column(Text, default="{}")
    veto_reason = Column(String(256), nullable=True)
    rationale = Column(Text, default="")


class CounterfactualDB(Base):
    __tablename__ = "counterfactual_trades"

    id = Column(String(36), primary_key=True)
    decision_id = Column(String(36), nullable=False, index=True)
    instrument = Column(String(64), nullable=False)
    shadow_entry_price = Column(Float, nullable=False)
    shadow_exit_price = Column(Float, nullable=True)
    hypothetical_pnl = Column(Float, nullable=True)
    hypothetical_pnl_pct = Column(Float, nullable=True)
    tracking_duration_sec = Column(Integer, default=0)
    evaluated_at = Column(DateTime, default=utc_now, index=True)


class SignalOutcomeDB(Base):
    __tablename__ = "signal_outcomes"
    decision_id = Column(String(36), primary_key=True)
    status = Column(String(32), nullable=False)
    reason = Column(Text, nullable=True)
    contract_json = Column(Text, nullable=True)


class PendingShadowDB(Base):
    __tablename__ = "pending_shadows"

    decision_id = Column(String(36), primary_key=True)
    instrument = Column(String(96), nullable=False, index=True)
    underlying = Column(String(32), nullable=False)
    entry = Column(Float, nullable=False)
    stop = Column(Float, nullable=False)
    target = Column(Float, nullable=False)
    side = Column(String(4), nullable=False)
    started_at = Column(DateTime, default=utc_now, nullable=False)


class CandleDB(Base):
    __tablename__ = "market_candles"

    id = Column(Integer, primary_key=True, autoincrement=True)
    instrument = Column(String(64), nullable=False, index=True)
    timeframe = Column(String(8), default="1m", index=True)
    timestamp = Column(DateTime, nullable=False, index=True)
    open = Column(Float, nullable=False)
    high = Column(Float, nullable=False)
    low = Column(Float, nullable=False)
    close = Column(Float, nullable=False)
    volume = Column(Integer, default=0)
    open_interest = Column(Integer, default=0)


class EquitySnapshotDB(Base):
    __tablename__ = "equity_snapshots"

    id = Column(Integer, primary_key=True, autoincrement=True)
    account_id = Column(String(36), nullable=False, index=True)
    equity = Column(Float, nullable=False)
    unrealized_pnl = Column(Float, default=0.0)
    realized_pnl = Column(Float, default=0.0)
    timestamp = Column(DateTime, default=utc_now, index=True)


class PostMortemDB(Base):
    __tablename__ = "post_mortem_records"

    id = Column(String(36), primary_key=True)
    position_id = Column(String(36), nullable=False, index=True)
    instrument = Column(String(64), nullable=False)
    realized_pnl = Column(Float, nullable=False)
    won = Column(Boolean, nullable=False)
    verdict = Column(String(48), nullable=False)
    fee_drag_pct = Column(Float, default=0.0)
    mae_ratio = Column(Float, default=0.0)
    mfe_ratio = Column(Float, default=0.0)
    forecast_prob = Column(Float, default=0.5)
    insight = Column(Text, default="")
    created_at = Column(DateTime, default=utc_now, index=True)


class EpisodicMemoryDB(Base):
    __tablename__ = "episodic_memory"

    case_id = Column(String(36), primary_key=True)
    instrument = Column(String(64), nullable=False)
    regime = Column(String(32), nullable=False)
    features_json = Column(Text, default="[]")
    action = Column(String(32), nullable=False)
    outcome_pnl = Column(Float, nullable=False)
    outcome_won = Column(Boolean, nullable=False)
    return_r = Column(Float, default=0.0)
    created_at = Column(DateTime, default=utc_now, index=True)


class RuntimeConfigDB(Base):
    __tablename__ = "runtime_config"

    key = Column(String(64), primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)


from sqlalchemy.engine import make_url

db_url = make_url(settings.DATABASE_URL)
if db_url.drivername in ("postgres", "postgresql"):
    db_url = db_url.set(drivername="postgresql+asyncpg")
if db_url.drivername == "postgresql+asyncpg" and "sslmode" in db_url.query:
    mode = db_url.query["sslmode"]
    db_url = db_url.difference_update_query(["sslmode"]).update_query_dict({"ssl": mode})
engine = create_async_engine(db_url, echo=settings.DEBUG, pool_pre_ping=True)
CatalogSession = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
AsyncSessionLocal = Scoped("sessions", CatalogSession)


async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Idempotent migration for existing SQLite databases missing MFE/MAE columns
        columns = await conn.run_sync(lambda sync: inspect(sync).get_columns("positions"))
        existing_cols = {column["name"] for column in columns}
        if "marked_at" not in existing_cols:
            await conn.execute(text("ALTER TABLE positions ADD COLUMN marked_at DATETIME" if conn.dialect.name == "sqlite" else "ALTER TABLE positions ADD COLUMN marked_at TIMESTAMP"))
        if "initial_stop_loss" not in existing_cols:
            await conn.execute(text("ALTER TABLE positions ADD COLUMN initial_stop_loss FLOAT"))
        if "max_favorable_excursion" not in existing_cols:
            await conn.execute(
                text("ALTER TABLE positions ADD COLUMN max_favorable_excursion FLOAT DEFAULT 0.0")
            )
        if "max_adverse_excursion" not in existing_cols:
            await conn.execute(
                text("ALTER TABLE positions ADD COLUMN max_adverse_excursion FLOAT DEFAULT 0.0")
            )

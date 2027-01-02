import logging
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from app.database import Base, DATABASE_URL
from app.logging_config import attach_migration_file_handler, install_short_logger_names
from app import models  # noqa: F401  (registers the models for autogenerate)

config = context.config
# ConfigParser treats '%' as interpolation. Special characters in passwords are
# url-encoded to %XX by quote_plus: escape them here, or it raises a
# ValueError.
config.set_main_option("sqlalchemy.url", DATABASE_URL.replace("%", "%%"))

if config.config_file_name is not None:
    fileConfig(config.config_file_name)
    # Migrations run as a separate process (alembic upgrade head), configured by
    # alembic.ini — not configure_logging(). Shorten names here too so the
    # migration banner reads "INFO alembic …" like the rest of the docker logs.
    install_short_logger_names(*logging.getLogger().handlers)
    # LOG_FILE captures this migration run too: without it, a failing upgrade
    # was only visible in docker logs, which the image update that triggered
    # the migration tends to throw away.
    attach_migration_file_handler()

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=DATABASE_URL,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        render_as_batch=DATABASE_URL.startswith("sqlite"),
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        is_sqlite = connection.dialect.name == "sqlite"
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            # SQLite's ALTER TABLE is severely limited; batch mode
            # recreates tables under the hood so alter_column / drop_column
            # work the same way on both dialects.
            render_as_batch=is_sqlite,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()

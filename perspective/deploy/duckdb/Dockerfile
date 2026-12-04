FROM python:3.14.10-slim@sha256:22eafb370920ad8b429e0aec3fff433e0669968519f5d60469d83729c138b28b

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HOME=/work \
    TMPDIR=/work \
    PERSPECTIVE_DATA=/data \
    PERSPECTIVE_EXTENSIONS=/opt/duckdb-extensions

COPY deploy/duckdb/requirements.txt /tmp/requirements.txt
RUN pip install --no-compile --require-hashes -r /tmp/requirements.txt && rm /tmp/requirements.txt
RUN python -c "import duckdb, os; connection = duckdb.connect(config={'extension_directory': os.environ['PERSPECTIVE_EXTENSIONS']}); [connection.execute('INSTALL ' + name) for name in ('httpfs', 'aws')]"

COPY duckdb-server/duckdb_server.py /opt/duckdb-server/duckdb_server.py
RUN mkdir /work && chown 65534:65534 /work

USER 65534:65534
WORKDIR /opt/duckdb-server
EXPOSE 8091
CMD ["python", "-m", "uvicorn", "duckdb_server:app", "--host", "0.0.0.0", "--port", "8091", "--no-server-header", "--no-access-log"]

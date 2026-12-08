# Job Spark du Data Lake : Spark 3.5 (local), Delta Lake 3.3, lecture/écriture S3 vers RustFS
FROM python:3.11-slim-bookworm

# Spark a besoin de Java 17
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-17-jre-headless procps curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

ENV PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Jars ajoutés à Spark : Delta Lake et le connecteur S3 (s3a://) compatible avec Spark 3.5 (Hadoop 3.3.4).
# Empreintes SHA-1 publiées par Maven Central : le build échoue si un fichier téléchargé est différent.
ARG MAVEN=https://repo1.maven.org/maven2
RUN cd "$(python -c 'import os, pyspark; print(os.path.join(os.path.dirname(pyspark.__file__), "jars"))')" \
 && curl -fsSLO "$MAVEN/io/delta/delta-spark_2.12/3.3.0/delta-spark_2.12-3.3.0.jar" \
 && curl -fsSLO "$MAVEN/io/delta/delta-storage/3.3.0/delta-storage-3.3.0.jar" \
 && curl -fsSLO "$MAVEN/org/apache/hadoop/hadoop-aws/3.3.4/hadoop-aws-3.3.4.jar" \
 && curl -fsSLO "$MAVEN/com/amazonaws/aws-java-sdk-bundle/1.12.262/aws-java-sdk-bundle-1.12.262.jar" \
 && printf '%s\n' \
    "f3ed9d3e1e34a4e2d45b810ea3dfa454e1d00d01  delta-spark_2.12-3.3.0.jar" \
    "a333a4c92ddcf4894f039708627ac561046ff036  delta-storage-3.3.0.jar" \
    "a65839fbf1869f81a1632e09f415e586922e4f80  hadoop-aws-3.3.4.jar" \
    "02deec3a0ad83d13d032b1812421b23d7a961eea  aws-java-sdk-bundle-1.12.262.jar" \
    | sha1sum -c -

COPY lake ./lake
COPY tests ./tests
COPY pytest.ini ./

RUN useradd --create-home spark
USER spark

ENTRYPOINT ["python", "-m", "lake.cli"]
CMD ["run"]

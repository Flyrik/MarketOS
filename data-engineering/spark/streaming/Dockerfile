# Job Spark Structured Streaming : Kafka (topic market.inventory.stock) → tables Delta dans RustFS
FROM python:3.11-slim-bookworm

# Spark a besoin de Java 17
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-17-jre-headless procps curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

ENV PYTHONUNBUFFERED=1
WORKDIR /app
# pyspark d'abord, seul : la couche des jars ci-dessous reste en cache quand requirements.txt change
RUN pip install --no-cache-dir pyspark==3.5.3

# Jars ajoutés à Spark 3.5.3 : lecture de Kafka, Delta Lake, connecteur S3 (s3a://) pour RustFS.
# Empreintes SHA-1 publiées par Maven Central : le build échoue si un fichier téléchargé est différent.
ARG MAVEN=https://repo1.maven.org/maven2
RUN cd "$(python -c 'import os, pyspark; print(os.path.join(os.path.dirname(pyspark.__file__), "jars"))')" \
 && curl -fsSLO "$MAVEN/org/apache/spark/spark-sql-kafka-0-10_2.12/3.5.3/spark-sql-kafka-0-10_2.12-3.5.3.jar" \
 && curl -fsSLO "$MAVEN/org/apache/spark/spark-token-provider-kafka-0-10_2.12/3.5.3/spark-token-provider-kafka-0-10_2.12-3.5.3.jar" \
 && curl -fsSLO "$MAVEN/org/apache/kafka/kafka-clients/3.4.1/kafka-clients-3.4.1.jar" \
 && curl -fsSLO "$MAVEN/org/apache/commons/commons-pool2/2.11.1/commons-pool2-2.11.1.jar" \
 && curl -fsSLO "$MAVEN/io/delta/delta-spark_2.12/3.3.0/delta-spark_2.12-3.3.0.jar" \
 && curl -fsSLO "$MAVEN/io/delta/delta-storage/3.3.0/delta-storage-3.3.0.jar" \
 && curl -fsSLO "$MAVEN/org/apache/hadoop/hadoop-aws/3.3.4/hadoop-aws-3.3.4.jar" \
 && curl -fsSLO "$MAVEN/com/amazonaws/aws-java-sdk-bundle/1.12.262/aws-java-sdk-bundle-1.12.262.jar" \
 && printf '%s\n' \
    "c02934d5ba19bf35c1ff51659c1e9b6d397d73fa  spark-sql-kafka-0-10_2.12-3.5.3.jar" \
    "ea73044cc379a5718331bdaa83814d787e907118  spark-token-provider-kafka-0-10_2.12-3.5.3.jar" \
    "a2f55251deb3d31a21903a0cfbd4d1fa6b7463ca  kafka-clients-3.4.1.jar" \
    "8970fd110c965f285ed4c6e40be7630c62db6f68  commons-pool2-2.11.1.jar" \
    "f3ed9d3e1e34a4e2d45b810ea3dfa454e1d00d01  delta-spark_2.12-3.3.0.jar" \
    "a333a4c92ddcf4894f039708627ac561046ff036  delta-storage-3.3.0.jar" \
    "a65839fbf1869f81a1632e09f415e586922e4f80  hadoop-aws-3.3.4.jar" \
    "02deec3a0ad83d13d032b1812421b23d7a961eea  aws-java-sdk-bundle-1.12.262.jar" \
    | sha1sum -c -

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY stream ./stream
COPY tests ./tests
COPY pytest.ini ./

# Le checkpoint (où en est la lecture de Kafka) vit dans un volume : il survit à un redémarrage
RUN useradd --create-home spark && mkdir -p /checkpoints && chown spark /checkpoints
USER spark

ENTRYPOINT ["python", "-m", "stream.cli"]
CMD ["run"]

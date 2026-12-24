# OpenSearch image for local development and the single production server (Step 21).
# Removes the Performance Analyzer plugin, which logs errors on every start when the
# security plugin is disabled and is not needed.
# Adds analysis-icu (ICU tokenizer + transliteration for Hindi/Hinglish search, Step 10); AWS
# OpenSearch Service ships it built in. After changing this file:
#   docker compose up -d --build opensearch
FROM opensearchproject/opensearch:3.10.1@sha256:e4376b22e50c281676aba06a35eefcb28c6481d956ac751c71f2a4551eb4a108

RUN /usr/share/opensearch/bin/opensearch-plugin remove opensearch-performance-analyzer
RUN /usr/share/opensearch/bin/opensearch-plugin install --batch analysis-icu

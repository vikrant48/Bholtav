# Local-development OpenSearch image.
# Removes the Performance Analyzer plugin, which logs errors on every start when the
# security plugin is disabled and is not needed locally. Search-related plugins
# (e.g. ICU / Indic analysis for Hindi search) will be added here in Step 10.
FROM opensearchproject/opensearch:3.10.1@sha256:e4376b22e50c281676aba06a35eefcb28c6481d956ac751c71f2a4551eb4a108

RUN /usr/share/opensearch/bin/opensearch-plugin remove opensearch-performance-analyzer

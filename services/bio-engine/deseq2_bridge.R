#!/usr/bin/env Rscript
# Bio-Research OS — Reproducible R/Bioconductor DESeq2 Bridge
# Usage (inside bioconductor/bioconductor_docker or Biocontainers image):
#   Rscript deseq2_bridge.R counts.csv coldata.csv out_deseq2.tsv

suppressPackageStartupMessages({
  library(DESeq2)
})

args <- commandArgs(trailingOnly = TRUE)
if (length(args) < 3) {
  stop("Usage: Rscript deseq2_bridge.R <counts.csv> <coldata.csv> <output.tsv>")
}

counts_path <- args[[1]]
coldata_path <- args[[2]]
output_path <- args[[3]]

counts <- as.matrix(read.csv(counts_path, row.names = 1, check.names = FALSE))
coldata <- read.csv(coldata_path, row.names = 1, stringsAsFactors = TRUE)

stopifnot(all(colnames(counts) == rownames(coldata)))
coldata$condition <- relevel(coldata$condition, ref = "control")

dds <- DESeqDataSetFromMatrix(
  countData = round(counts),
  colData = coldata,
  design = ~ condition
)
dds <- dds[rowSums(counts(dds)) >= 10, ]
dds <- DESeq(dds)

res <- results(dds, contrast = c("condition", "treated", "control"))
res_df <- as.data.frame(res)
res_df$gene <- rownames(res_df)
res_df <- res_df[order(res_df$padj), c("gene", "baseMean", "log2FoldChange", "lfcSE", "stat", "pvalue", "padj")]

write.table(res_df, file = output_path, sep = "\t", quote = FALSE, row.names = FALSE)
message(sprintf("[Bio-Research OS] DESeq2 v%s wrote %d genes to %s", packageVersion("DESeq2"), nrow(res_df), output_path))

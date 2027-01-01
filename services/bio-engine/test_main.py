"""Lightweight syntax and contract tests for services/bio-engine/main.py.

Runs with Python stdlib only so CI can validate bio-engine without installing
heavy scientific stacks (scanpy/pydeseq2/anndata). When FastAPI/Pydantic are
present, route handler and validator unit checks execute as well.
"""

from __future__ import annotations

import ast
import importlib.util
import pathlib
import types
import unittest

MAIN_PATH = pathlib.Path(__file__).with_name("main.py")


class BioEngineStaticContractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.source = MAIN_PATH.read_text(encoding="utf-8")
        self.tree = ast.parse(self.source, filename=str(MAIN_PATH))

    def test_expected_routes_and_guards_exist(self) -> None:
        defined_funcs = {
            node.name for node in ast.walk(self.tree) if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        for required in (
            "health",
            "validate_rocrate",
            "verify_claim",
            "scrna_qc",
            "analyze_deg",
            "_confine_data_path",
            "require_service_token",
            "validate_raw_integer_counts",
            "build_design_warnings",
            "http_exception_handler",
            "validation_exception_handler",
            "parse_traceparent",
            "format_traceparent",
            "scrub_telemetry_str",
            "render_prometheus_metrics",
            "metrics_endpoint",
        ):
            self.assertIn(required, defined_funcs, f"Missing required symbol: {required}")

        for route in ("/health", "/metrics", "/v1/rocrate/validate", "/v1/claims/verify", "/v1/scrna/qc", "/v1/deg/analyze"):
            self.assertIn(f'"{route}"', self.source, f"Missing expected route: {route}")

    def test_no_wildcard_cors_enabled(self) -> None:
        self.assertIn('o.strip() != "*"', self.source)

    def test_raw_count_gate_and_schurch_guardrail_logic(self) -> None:
        """Compile and test pure-Python helper functions even without FastAPI installed."""
        wanted = {"validate_raw_integer_counts", "build_design_warnings"}
        extracted = [
            node
            for node in self.tree.body
            if isinstance(node, ast.FunctionDef) and node.name in wanted
        ]
        self.assertEqual(len(extracted), 2)
        mod = ast.Module(body=extracted, type_ignores=[])
        ns: dict = {"math": __import__("math"), "Any": object, "List": list, "Sequence": list}
        exec(compile(mod, str(MAIN_PATH), "exec"), ns)

        validate_fn = ns["validate_raw_integer_counts"]
        warn_fn = ns["build_design_warnings"]

        Row = lambda g, c, t: types.SimpleNamespace(gene=g, control_counts=c, treated_counts=t)

        # Valid raw integer counts pass
        ok_rows = [Row("G1", [10, 12, 11], [40, 44, 42]), Row("G2", [20, 22, 19], [20, 18, 21])]
        self.assertEqual(validate_fn(ok_rows, "pydeseq2"), [])

        # Float / normalized values MUST fail loudly for PyDESeq2 (including 10.0!)
        float_rows = [Row("G1", [10.0, 12, 11], [40, 44, 42]), Row("G2", [20, 22, 19], [20, 18, 21])]
        with self.assertRaisesRegex(ValueError, "raw unnormalized integer counts"):
            validate_fn(float_rows, "pydeseq2")

        frac_rows = [Row("G1", [10.4, 12.1, 11.2], [40.5, 44.0, 42.1]), Row("G2", [20, 22, 19], [20, 18, 21])]
        with self.assertRaisesRegex(ValueError, "PyDESeq2 requires raw unnormalized integer counts"):
            validate_fn(frac_rows, "pydeseq2")

        # Negative and non-finite values fail loudly
        neg_rows = [Row("G1", [-1, 12, 11], [40, 44, 42]), Row("G2", [20, 22, 19], [20, 18, 21])]
        with self.assertRaisesRegex(ValueError, "negative count"):
            validate_fn(neg_rows, "pydeseq2")

        nan_rows = [Row("G1", [float("nan"), 12, 11], [40, 44, 42]), Row("G2", [20, 22, 19], [20, 18, 21])]
        with self.assertRaisesRegex(ValueError, "non-finite"):
            validate_fn(nan_rows, "pydeseq2")

        # Exploratory Welch warns on fractional values instead of crashing
        welch_warns = validate_fn(frac_rows, "welch_scipy")
        self.assertTrue(any("exploratory sensitivity check" in w for w in welch_warns))

        # Schurch et al. (2016), library-size skew, composition skew, and exploratory framing
        design_warns = warn_fn(3, 3, [1000, 4500, 1200, 1100, 1000, 1000], [0.2, 0.55], "welch_scipy")
        self.assertTrue(any("Schurch et al. (2016)" in w for w in design_warns))
        self.assertTrue(any("library-size imbalance" in w for w in design_warns))
        self.assertTrue(any("Composition skew" in w for w in design_warns))
        self.assertTrue(any("NOT equivalent to PyDESeq2" in w for w in design_warns))

        # High-replicate balanced study clears small-sample warning
        ok_warns = warn_fn(6, 6, [1000] * 12, [0.1] * 12, "pydeseq2")
        self.assertEqual(ok_warns, [])

    def test_vst_rlog_recommendation_present(self) -> None:
        self.assertIn("VST", self.source)
        self.assertIn("rlog", self.source)
        self.assertIn("pca_recommendation", self.source)

    def test_traceparent_scrubbing_and_prometheus_metrics(self) -> None:
        import re
        import secrets

        wanted = {"parse_traceparent", "format_traceparent", "scrub_telemetry_str", "render_prometheus_metrics"}
        extracted = [
            node
            for node in self.tree.body
            if isinstance(node, ast.FunctionDef) and node.name in wanted
        ]
        self.assertEqual(len(extracted), 4)
        mod = ast.Module(body=extracted, type_ignores=[])
        trace_re = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$", re.IGNORECASE)
        secret_re = re.compile(
            r"(Bearer\s+[A-Za-z0-9._~+/=-]+|sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})",
            re.IGNORECASE,
        )
        metrics_store = {
            "requests_total": {("POST", "/v1/deg/analyze", "200"): 3},
            "request_duration_sum": 1.25,
            "request_duration_count": 3,
            "deg_duration_sum": 0.9,
            "deg_duration_count": 2,
            "deg_errors_total": 1,
        }
        ns: dict = {
            "Optional": object,
            "Tuple": tuple,
            "re": re,
            "secrets": secrets,
            "_TRACEPARENT_RE": trace_re,
            "_SECRET_VALUE_RE": secret_re,
            "_METRICS": metrics_store,
        }
        exec(compile(mod, str(MAIN_PATH), "exec"), ns)

        valid_tp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        tid, psid = ns["parse_traceparent"](valid_tp)
        self.assertEqual(tid, "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(psid, "00f067aa0ba902b7")
        self.assertEqual(ns["format_traceparent"](tid, psid), valid_tp)

        # Invalid traceparent mints fresh trace_id
        new_tid, new_psid = ns["parse_traceparent"]("00-00000000000000000000000000000000-0000000000000000-01")
        self.assertEqual(len(new_tid), 32)
        self.assertIsNone(new_psid)

        # PII/secret scrubbing
        scrubbed = ns["scrub_telemetry_str"]("email alice@biotech.org Bearer secretjwt sk-1234567890")
        self.assertNotIn("alice@biotech.org", scrubbed)
        self.assertNotIn("secretjwt", scrubbed)
        self.assertNotIn("sk-1234567890", scrubbed)

        prom = ns["render_prometheus_metrics"]()
        self.assertIn('bio_engine_requests_total{method="POST",path="/v1/deg/analyze",status="200"} 3', prom)
        self.assertIn("bio_engine_deg_duration_seconds_sum 0.900000", prom)
        self.assertIn("bio_engine_deg_errors_total 1", prom)

    @unittest.skipUnless(
        importlib.util.find_spec("fastapi") is not None and importlib.util.find_spec("pydantic") is not None,
        "FastAPI/Pydantic not installed in this environment",
    )
    def test_path_confinement_blocks_traversal(self) -> None:
        import main as engine  # type: ignore
        from fastapi import HTTPException

        with self.assertRaises(HTTPException) as ctx:
            engine._confine_data_path("../../etc/passwd", ".h5ad")
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx2:
            engine._confine_data_path("../../etc/sample.h5ad", ".h5ad")
        self.assertEqual(ctx2.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()

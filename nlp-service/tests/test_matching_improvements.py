"""Focused unit regressions; synthetic inputs only. Not executed by Codex."""
from pathlib import Path
import re
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.nlp.common.preprocessing import tokenize_to_string as common_tokens
from app.nlp.matching.preprocessing import tokenize, tokenize_to_string
from app.nlp.matching.feature_extraction import build_vectorizer
from app.nlp.matching.similarity import rank_jobs
from app.schemas.job_matching import JobMatchRequest
from app.services.job_matching_service import PROFILE_WEIGHT, RESUME_WEIGHT, match_jobs


def request(resume=None, count=3, top_k=10):
    candidate = {"text": "Python SQL"}
    if resume is not None:
        candidate["resume_text"] = resume
    return JobMatchRequest(schema_version="job-matching.v1", candidate=candidate,
        jobs=[{"job_posting_id": f"00000000-0000-4000-8000-{index:012d}", "text": "Python SQL"}
              for index in range(1, count + 1)], options={"top_k": top_k, "min_score": 0.05})


class MatchingImprovements(unittest.TestCase):
    def test_technical_names_preserve_distinct_features_and_case(self):
        names = ["C", "C++", "C#", ".NET", "ASP.NET", "Node.js", "Next.js", "Vue.js", "React.js", "CI/CD"]
        tokens = tokenize(" ".join(names))
        for name in names:
            self.assertIn(name.lower(), tokens)
        self.assertEqual(len(tokens), len(names))
        self.assertEqual(tokenize_to_string("NODE.JS C++ ASP.NET"), "node.js c++ asp.net")
        scores = rank_jobs("C++", ["C++", "C", "C#"])
        self.assertAlmostEqual(scores[0], 1.0)
        self.assertEqual(scores[1:], [0.0, 0.0])

    def test_matching_preserves_common_thai_english_stopword_processing(self):
        sentence = "พัฒนาโปรแกรม Python and the ฐานข้อมูล"
        self.assertEqual(tokenize_to_string(sentence), common_tokens(sentence))
        self.assertIn("node.js", tokenize("พัฒนาNode.jsและฐานข้อมูล"))

    def test_chatbot_factory_keeps_the_common_preprocessor(self):
        self.assertIs(build_vectorizer().preprocessor, common_tokens)
        self.assertIs(build_vectorizer(matching=True).preprocessor, tokenize_to_string)
        self.assertNotEqual(common_tokens("C++ C#"), tokenize_to_string("C++ C#"))

    def test_weights_agree_with_backend_contract(self):
        source = (Path(__file__).resolve().parents[2] / "backend/src/services/jobMatchingExplanation.service.js").read_text(encoding="utf-8")
        self.assertEqual(PROFILE_WEIGHT, float(re.search(r"profile:\s*(0\.\d+)", source).group(1)))
        self.assertEqual(RESUME_WEIGHT, float(re.search(r"resume:\s*(0\.\d+)", source).group(1)))
        self.assertEqual(PROFILE_WEIGHT + RESUME_WEIGHT, 1)

    def test_combined_weights_use_unrounded_components(self):
        with patch("app.services.job_matching_service._rank_or_zero", side_effect=[[0.2, 0.8, 0], [0.9, 0.1, 0]]):
            matches = match_jobs(request("Resume text"))
        self.assertEqual([row.score for row in matches], [0.69, 0.31])
        self.assertEqual([row.rank for row in matches], [1, 2])

    def test_missing_channel_is_not_sent_and_valid_zero_similarity_is_not_missing(self):
        with patch("app.services.job_matching_service._rank_or_zero", return_value=[0.8, 0, 0]) as score:
            self.assertEqual(match_jobs(request())[0].score, 0.8)
            self.assertEqual(score.call_count, 1)
        with patch("app.services.job_matching_service._rank_or_zero", side_effect=[[1, 0, 0], [0, 0, 0]]):
            self.assertEqual(match_jobs(request("Rust experience"))[0].score, 0.3)

    def test_raw_threshold_rounded_ties_and_top_k_stay_unchanged(self):
        with patch("app.services.job_matching_service._rank_or_zero", return_value=[0.04999, 0.05001, 0.567891, 0.567892]):
            matches = match_jobs(request(count=4, top_k=3))
        self.assertEqual([row.score for row in matches], [0.5679, 0.5679, 0.05])
        self.assertEqual([row.job_posting_id[-1] for row in matches], ["3", "4", "2"])
        self.assertEqual([row.rank for row in matches], [1, 2, 3])


if __name__ == "__main__":
    unittest.main()

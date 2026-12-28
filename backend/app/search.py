"""Shared fuzzy search toolkit.

Custom rapidfuzz-backed scorer for UI search (books, authors, series).
"""
import sys

from rapidfuzz import utils
from rapidfuzz.distance import Indel
from rapidfuzz.fuzz import ratio as _ratio


def search_preprocess(s: str | None) -> str:
    """Normalize a string for fuzzy matching.

    Runs rapidfuzz's default_process (lowercase, replace non-alphanum
    with spaces) plus:
    - Russian ё→е normalisation that default_process doesn't cover
    - Whitespace collapse (default_process leaves double spaces where
      punctuation used to be).

    Applied to both query and haystack values so they meet in the
    same canonical form.
    """
    if not s:
        return ""
    s = s.replace("ё", "е").replace("Ё", "Е")
    s = utils.default_process(s)
    return " ".join(s.split())


def _token_match_score(q_token: str, c_token: str) -> float:
    """Score how well q_token matches c_token, 0-100. The min of:

    - **LCS coverage from the query perspective**: what fraction of
      q_token appears in-order inside c_token. Catches prefix / typo
      cases: 'тайфун' → 'тайфуны' = 100%, 'достоевск' → 'достоевский'
      = 100%, 'короли' → 'кори' = 67%.

    - **Symmetric fuzz.ratio** (Levenshtein-based): forces overall
      edit distance to be small. Keeps LCS from being too permissive
      when two short words happen to share enough letters in order:
      'короли' vs 'космобиолухи' has LCS 83 but ratio 55, so the min
      (55) correctly rejects the match. 'крыса' vs 'корсакова' has
      LCS 80 but ratio ~57 → rejected.
    """
    if not q_token or not c_token:
        return 0.0
    indel = Indel.distance(q_token, c_token)
    lcs_len = (len(q_token) + len(c_token) - indel) / 2
    lcs_coverage = (lcs_len / len(q_token)) * 100.0
    ratio = _ratio(q_token, c_token)
    return min(lcs_coverage, ratio)


# A word close enough to the query word matches it even without containing it.
_CLOSE_WORD_SCORE = 75.0


def _best_word_score(q_token: str, c_tokens: list[str]) -> float:
    """Best score among the words matching q_token, 0 if none does."""
    scored = ((c, _token_match_score(q_token, c)) for c in c_tokens)
    return max(
        (score for c, score in scored if score >= _CLOSE_WORD_SCORE or q_token in c),
        default=0.0,
    )


def token_min_ratio(
    query: str,
    choice: str,
    *,
    processor=None,
    score_cutoff: float = 0.0,
    **_: object,
) -> float:
    """Custom rapidfuzz-compatible scorer: the weakest of the query
    words' best scores, 0 if any query word matches no word of choice.

    A query word matches a word of choice if it is a part of it or the
    two are close (`_CLOSE_WORD_SCORE`).

    Signature follows the rapidfuzz custom-scorer contract:
    process.extract applies `processor` to both query and choice
    externally before this runs. `score_cutoff` is accepted for API
    compatibility but not used as an early-exit (the loops are cheap).
    """
    q_tokens = query.split()
    c_tokens = choice.split()
    if not q_tokens or not c_tokens:
        return 0.0
    per_token_best = [_best_word_score(qt, c_tokens) for qt in q_tokens]
    return min(per_token_best)


# score_cutoff for process.extract: drops only the choices scored 0.
SEARCH_SCORE_CUTOFF = sys.float_info.min

# Hardcoded cap for authors/series in search results. The router's
# `limit` parameter only applies to books. 10 is what the old LIKE-based
# implementation shipped with, kept for wire-compat with SearchPage.
AUTHORS_SERIES_LIMIT = 10

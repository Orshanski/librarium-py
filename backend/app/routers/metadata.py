from typing import Annotated, cast
import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from ..auth import CurrentUser, get_current_user
from ..covers.download import UpstreamStatusError, download_cover
from ..dtos.metadata import MetadataResultDict, MetadataSearchResponse
from ..exceptions import BadInputError
from ..providers import search_metadata

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/metadata", tags=["metadata"])


ALLOWED_COVER_DOMAINS = {"litres.ru", "www.litres.ru", "cv5.litres.ru", "cdn.litres.ru", "books.google.com", "encrypted-tbn0.gstatic.com", "books.googleusercontent.com"}


@router.get("/search", response_model=MetadataSearchResponse)
def search(user: Annotated[CurrentUser, Depends(get_current_user)], q: str = "", providers: str = "litres"):
    if not q.strip():
        return MetadataSearchResponse(results=[])
    provider_list = [p.strip() for p in providers.split(",") if p.strip()]
    try:
        results = search_metadata(q.strip(), provider_list)
    except Exception:
        log.exception("Metadata search failed")
        return MetadataSearchResponse(results=[])
    return MetadataSearchResponse(results=cast(list[MetadataResultDict], [r.to_dict() for r in results]))


@router.get("/cover-proxy")
def cover_proxy(user: Annotated[CurrentUser, Depends(get_current_user)], url: str = ""):
    if not url:
        raise BadInputError("URL required")

    try:
        content, media_type = download_cover(url, ALLOWED_COVER_DOMAINS)
    except UpstreamStatusError as e:
        raise HTTPException(status_code=e.status_code, detail="Upstream error")
    return Response(content=content, media_type=media_type)

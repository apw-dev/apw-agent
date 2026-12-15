package desktop

import (
	"fmt"
	"net/http"

	"github.com/apw-dev/apw-agent/internal/core"
)

// handleDiscard cancels an unfinished, unapplied, or failed task so its retained
// worktree can be discarded. Active or already-completed tasks are rejected.
func (s *Server) handleDiscard(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	backend, err := s.backend(r.Context())
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "backend_unavailable", err.Error())
		return
	}
	job, err := backend.Get(r.Context(), id, desktopOwner)
	if err != nil {
		if isTransportError(err) {
			writeError(w, http.StatusServiceUnavailable, "backend_unavailable", err.Error())
		} else {
			writeError(w, http.StatusNotFound, "not_found", "task not found")
		}
		return
	}
	switch job.Status {
	case core.StatusReady, core.StatusPreview, core.StatusFailed, core.StatusInterrupted:
	default:
		writeError(w, http.StatusConflict, "not_discardable", fmt.Sprintf("task is %s and cannot be discarded", job.Status))
		return
	}
	if err := backend.Cancel(r.Context(), id, desktopOwner); err != nil {
		if isTransportError(err) {
			writeError(w, http.StatusServiceUnavailable, "backend_unavailable", err.Error())
		} else {
			writeError(w, http.StatusBadRequest, "discard_failed", err.Error())
		}
		return
	}
	updated, err := backend.Get(r.Context(), id, desktopOwner)
	if err != nil {
		if isTransportError(err) {
			writeError(w, http.StatusServiceUnavailable, "backend_unavailable", err.Error())
			return
		}
		jobCopy := *job
		jobCopy.Status = core.StatusCancelled
		jobCopy.CancelRequested = true
		writeJSON(w, &jobCopy)
		return
	}
	writeJSON(w, updated)
}

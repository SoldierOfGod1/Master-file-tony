package server

import (
	"net/http"
	"strconv"
	"strings"
)

// RegisterNetworkStateRoutes wires the State of the Network endpoints.
// Read-only — every route serves from the in-memory snapshot the
// poller refreshes on a 30s cadence (configurable via
// NETWORKSTATE_INTERVAL env var). Refresh endpoint forces a fresh
// poll but the in-flight guard collapses concurrent calls to one.
//
// Same gating posture as the Sales surface: no env gate today
// because the dashboard is read-only and the upstream (ClickHouse)
// is read-only at the user level. RAIN_SUPPORT_L2 only matters for
// surfaces that can pivot or reveal customer PII; this dashboard
// shows aggregate network telemetry only.
func RegisterNetworkStateRoutes(mux *http.ServeMux, api *API) {
	mux.HandleFunc("GET /api/v1/networkstate/snapshot", api.handleNetworkStateSnapshot)
	mux.HandleFunc("POST /api/v1/networkstate/refresh", api.handleNetworkStateRefresh)
	mux.HandleFunc("GET /api/v1/networkstate/history", api.handleNetworkStateHistory)
}

func (a *API) handleNetworkStateSnapshot(w http.ResponseWriter, r *http.Request) {
	if a.NetworkState == nil {
		jsonError(w, http.StatusServiceUnavailable,
			"network state poller not initialised — restart the backend after configuring a ClickHouse connection")
		return
	}
	snap := a.NetworkState.Snapshot()
	jsonOK(w, snap)
}

func (a *API) handleNetworkStateRefresh(w http.ResponseWriter, r *http.Request) {
	if a.NetworkState == nil {
		jsonError(w, http.StatusServiceUnavailable, "network state poller not initialised")
		return
	}
	snap := a.NetworkState.Refresh(r.Context())
	jsonOK(w, snap)
}

func (a *API) handleNetworkStateHistory(w http.ResponseWriter, r *http.Request) {
	if a.NetworkState == nil {
		jsonError(w, http.StatusServiceUnavailable, "network state poller not initialised")
		return
	}
	limit := 2880 // ~24h at 30s cadence by default
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 10000 {
			limit = n
		}
	}
	points, err := a.NetworkState.History(r.Context(), limit)
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	jsonOK(w, map[string]any{
		"points": points,
		"limit":  limit,
		"count":  len(points),
	})
}

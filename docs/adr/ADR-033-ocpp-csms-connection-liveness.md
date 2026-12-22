# ADR-033: OCPP CSMS connection liveness and identity takeover

- **Status:** Proposed
- **Date:** 2026-12-22
- **Related:** #389, #493

## Context

The CSMS gateway must never hold two active sessions for one charge point ID, because a command could
then reach the wrong connection. Rejecting every duplicate is not enough: when a station loses its
network, the server keeps the old connection open without noticing, and the returning station would be
locked out until TCP gives up.

Security Profile 0 has no authentication, so a new connection cannot prove that it is the real station.

OCPP-J (OCPP 2.1 Edition 2, Part 4) says that a station shall reconnect with increasing back-off and
should not repeat `BootNotification` (section 5.4), and that the server may send the WebSocket pings
(section 8.4). It does not describe what a CSMS does with a second connection for the same identity; the
rules below are our decision.

## Decision

1. **Heartbeat.** The gateway pings every session at `OCPP_CSMS_PING_INTERVAL_SEC` (default 30 s, clamped
   to 5–300 s, not possible to disable). A session with no inbound frame since the previous round is
   terminated.
2. **Takeover only from a dead connection.** When an ID is already held, the holder is pinged and has 5 s
   to show any sign of life. If it does, the newcomer is closed with 1008. If not, the holder is
   terminated and the newcomer is admitted. The same rule applies to a `BootNotification` serial number.
3. **One winner.** The final check and the registration run in one synchronous step. Calls that arrive
   while a claim is being decided are held back (at most 32) and handled in order.
4. **Identity.** A session is known by its URL identity and its serial number. A station that replaces its
   own dead connection keeps the serial number, since it does not send `BootNotification` again.
5. **Command outcome.** A command without an answer (timeout, lost connection, shutdown) is reported as
   `unknown`, never as success or as a certain failure.
6. **Shutdown.** `disconnect()` resolves only after the listener and all sockets are closed. If that does
   not happen within the limit, it rejects.

## Consequences

- A station that reconnects may wait up to 5 s for its first answer.
- Under SP0, someone on the network can still claim the ID of a station that is offline. The allowlist
  limits the possible IDs but is not authentication; that needs SP2 or SP3.
- Two stations that share one URL identity can no longer be connected together, even with different
  serial numbers. Stations that connect to the bare endpoint path are still told apart by serial number.
- If the old connection was already removed before the station returns, the serial number is not carried
  over, and commands addressed to it fail with "not found" until the next `BootNotification`.

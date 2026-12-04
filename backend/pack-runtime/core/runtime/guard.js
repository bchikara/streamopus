// Cue pack guard (docs/THEME_PACKS.md 5.2). Runs before any pack code in the
// sandboxed pack frame. The frame's CSP already blocks fetch, XHR, WebSocket,
// EventSource, beacons, workers, frames and loads from other paths; this
// removes the few ways out that CSP does not cover (WebRTC ICE traffic,
// WebTransport) and the in-browser channels a pack never needs.
(function () {
  'use strict';
  var gone = [
    'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription', 'RTCRtpSender',
    'RTCRtpReceiver', 'RTCRtpTransceiver', 'RTCDtlsTransport', 'RTCIceTransport', 'RTCSctpTransport', 'RTCCertificate',
    'WebTransport', 'BroadcastChannel', 'SharedWorker', 'Worker', 'PresentationRequest', 'Notification',
  ];
  for (var i = 0; i < gone.length; i++) {
    try { Object.defineProperty(window, gone[i], { value: undefined, writable: false, configurable: false }); } catch { /* not there */ }
  }
  try { Object.defineProperty(Navigator.prototype, 'sendBeacon', { value: function () { return false; }, writable: false, configurable: false }); } catch { /* not there */ }
  try { Object.defineProperty(window, 'open', { value: function () { return null; }, writable: false, configurable: false }); } catch { /* not there */ }
})();

// CloudFront Function (viewer-request) on the S3 behavior only.
// React Router paths have no file extension -> serve the SPA shell.
// Deliberately NOT done with distribution customErrorResponses: those also
// rewrite /api/* 403/404 responses from the backend into index.html.
function handler(event) {
  var request = event.request;
  var lastSegment = request.uri.substring(request.uri.lastIndexOf('/') + 1);
  if (!/\.[A-Za-z0-9]+$/.test(lastSegment)) {
    request.uri = '/index.html';
  }
  return request;
}

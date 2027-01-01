(function () {
  var DEFAULT_TIMEOUT_MS = 12000;

  function showThanks(form) {
    var error = form.querySelector(".quote-error");
    var thanks = form.parentElement.querySelector(".quote-thanks");
    if (error) error.hidden = true;
    form.hidden = true;
    if (thanks) thanks.hidden = false;
  }

  function showSendError(form) {
    var error = form.querySelector(".quote-error");
    var button = form.querySelector("button[type='submit']");
    if (button) button.disabled = false;
    if (!error) return;
    if (!error.querySelector('a[href="tel:+447907588541"]') || !error.querySelector('a[href="mailto:martink.kelly@yahoo.co.uk"]')) {
      error.innerHTML = 'The enquiry was not sent. Please call <a href="tel:+447907588541">07907 588 541</a> or email <a href="mailto:martink.kelly@yahoo.co.uk">martink.kelly@yahoo.co.uk</a>.';
    }
    error.hidden = false;
  }

  function deliveryConfirmed(response, data) {
    return Boolean(response && response.ok && data && String(data.success).toLowerCase() === "true");
  }

  function submitTimeoutMs(form) {
    var custom = Number(form.getAttribute("data-submit-timeout"));
    return custom > 0 ? custom : DEFAULT_TIMEOUT_MS;
  }

  document.querySelectorAll("form.quote-form").forEach(function (form) {
    if (new URLSearchParams(window.location.search).get("quote") === "sent") showThanks(form);

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var honey = form.querySelector("[name='_honey']");
      if (honey && honey.value) {
        showThanks(form);
        return;
      }
      var button = form.querySelector("button[type='submit']");
      var error = form.querySelector(".quote-error");
      if (error) error.hidden = true;
      if (button) button.disabled = true;

      var endpoint = form.getAttribute("action").replace("://formsubmit.co/", "://formsubmit.co/ajax/");
      var controller = typeof AbortController === "function" ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (controller) controller.abort();
      }, submitTimeoutMs(form));
      var options = {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new FormData(form)
      };
      if (controller) options.signal = controller.signal;

      fetch(endpoint, options).then(function (response) {
        return response.json().then(function (data) {
          return { response: response, data: data };
        }, function () {
          return { response: response, data: null };
        });
      }).then(function (result) {
        clearTimeout(timer);
        if (!deliveryConfirmed(result.response, result.data)) {
          showSendError(form);
          return;
        }
        showThanks(form);
      }).catch(function () {
        clearTimeout(timer);
        showSendError(form);
      });
    });
  });
})();

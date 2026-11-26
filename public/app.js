// Ask before destructive actions: <form data-confirm="Are you sure?">
document.addEventListener('submit', function (e) {
  var msg = e.target.getAttribute('data-confirm');
  if (msg && !window.confirm(msg)) e.preventDefault();
});

// On the entry form, show only the fields that fit the chosen type.
document.addEventListener('change', function (e) {
  if (e.target.name === 'kind') {
    var form = e.target.closest('.entry-form');
    if (form) form.setAttribute('data-kind', e.target.value);
  }
});

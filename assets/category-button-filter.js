(() => {
  let activeCategory = null;
  const rows = document.querySelectorAll(".post-list-row");
  const buttons = document.querySelectorAll(".post-category-label");

  function applyFilter(category) {
    activeCategory = activeCategory === category ? null : category;

    rows.forEach((row) => {
      const match = !activeCategory || row.dataset.category === activeCategory;
      row.hidden = !match;
    });

    buttons.forEach((button) => {
      const isSelected = activeCategory === button.dataset.category;
      button.classList.toggle("selected", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
  }

  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      applyFilter(button.dataset.category);
    });
  });
})();

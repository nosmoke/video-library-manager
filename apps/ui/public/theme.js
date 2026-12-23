// Runs before the page is drawn, so that the wrong theme never flashes. See src/theme.ts.
{
  const theme = localStorage.getItem("vlm.theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
}

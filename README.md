# Video Library Manager

Organizes a local collection of movies, series and other videos. A Windows app scans your folders,
and a website shows the same library from anywhere, including your phone.

Video files stay on your drives. Only information about them goes online, into your own Firebase
project, where one Google account has access. To identify videos, their file and folder names are sent
to Claude, movies are looked up in The Movie Database (TMDB) and series in TVmaze, and Claude helps to
choose the right one of the titles found.

This product uses the TMDB API but is not endorsed or certified by TMDB.
Details of series come from [TVmaze](https://www.tvmaze.com), licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- [ROADMAP.md](ROADMAP.md): what each version adds
- [docs/SETUP.md](docs/SETUP.md): connecting your own Firebase project, and developing
- [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md): how the library is stored
- [docs/RELEASING.md](docs/RELEASING.md): versions, tags and releases

Made by Guy Harel-Eilam and Claude.

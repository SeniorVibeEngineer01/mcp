# Aufnahmen für den Musikserver

Die 40 Einzeltöne stammen aus der [Versilian Community Sample Library](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e) von Versilian Studios und Mitwirkenden. Für die Aufnahmen gilt [CC0 1.0](LICENSE). Die Bibliothek liefert Instrumente. Melodie und Arrangement erzeugt der Server.

`bank.json` enthält für jeden Ton den Quellpfad im verlinkten Git-Stand, MIDI-Grundton, gemessene Stimmabweichung in Cent und die Position in `bank.pcm`. Bei Cajón und Shaker ist die Nummer die Anschlagsvariante. Positionen und Längen zählen einzelne Samples.

Für die kleine Offline-Auswahl wurden die Aufnahmen auf 24 kHz Mono resampelt, bei 35 Hz hochpassgefiltert, am Anschlag geschnitten, am Ende ausgeblendet und spitzennormalisiert. `bank.pcm` enthält die aufeinanderfolgenden Signale als vorzeichenbehaftete 16-Bit-Werte in Little-Endian-Reihenfolge. Der Server rendert daraus Stereo mit 48 kHz.

/**
 * French for the deck and the likes page. Kept in its own file and spread into
 * the shared dictionary, so the deck's copy can be read and changed in one place.
 * Keys are the English strings exactly as tr() writes them.
 */
export const deckFr: Record<string, string> = {
  // Navigation and titles
  'The deck': 'Le deck',
  'Likes': 'Favoris',
  'Your deck': 'Votre deck',
  'Dealing…': 'Distribution…',
  'Deal a new hand': 'Nouvelle main',
  'Deal another hand': 'Tirer une autre main',
  'Still in this deal': 'Encore dans cette main',
  'No more cards behind this one.': 'Plus aucune carte derrière celle-ci.',
  'The next sweep will fill the deck.': 'La prochaine collecte remplira le deck.',

  // The card
  'The posting': "L'annonce",
  'score': 'note',
  'dev match': 'match dev',
  'no score': 'sans note',
  'Not scored': 'Non noté',
  'Fit score {n} out of 100': 'Score de correspondance : {n} sur 100',
  '{n}% your kind': '{n}% dans vos goûts',
  '{n}% unlike what you keep': '{n}% hors de vos goûts',
  'How much this posting agrees with what you have kept': "À quel point cette annonce correspond à ce que vous gardez",
  'Remote': 'Télétravail',
  'On-site': 'Sur site',
  'today': "aujourd'hui",
  '{n} days ago': 'il y a {n} jours',
  'undated': 'sans date',
  'Words in the title': 'Mots du titre',
  'Swipe a few and this card starts explaining itself.': 'Quelques swipes et chaque carte explique pourquoi elle est là.',
  'Read it': 'Lire',
  'Open the posting': "Ouvrir l'annonce",
  'Keep': 'Garder',
  'Pass': 'Passer',
  'Read': 'Lire',
  'Undo': 'Annuler',
  'Senior': 'Senior',
  'Mid': 'Intermédiaire',
  'Junior': 'Junior',
  'Lead': 'Lead',
  'Intern': 'Stage',

  // Head
  'Keep the ones': 'Gardez celles qui',
  'worth reading.': 'valent la lecture.',
  'One posting at a time. Swipe right to keep it, left to pass, up to read it. What you keep teaches the next hand, and your likes stay on this device.':
    "Une annonce à la fois. Glissez à droite pour la garder, à gauche pour passer, vers le haut pour la lire. Ce que vous gardez oriente la main suivante, et vos favoris restent sur cet appareil.",
  'What it learned': 'Ce qu\'il a appris',

  // Learned rail
  'What this deck has learned': 'Ce que ce deck a appris',
  'Nothing yet. Every swipe is a vote for a country, a level, a pay band or a word in the title.':
    "Rien pour l'instant. Chaque swipe est un vote pour un pays, un niveau, une fourchette de salaire ou un mot du titre.",
  'Nothing yet. Each swipe votes for a country, a level, a pay band, a source and the words in the title.':
    "Rien pour l'instant. Chaque swipe vote pour un pays, un niveau, une fourchette de salaire, une source et les mots du titre.",
  '{kept} kept, {passed} passed': '{kept} gardées, {passed} passées',
  'Forget this': 'Oublier',
  'Forget {name}': 'Oublier {name}',
  'Kept': 'Gardées',
  'Passed': 'Passées',
  'In the index': "Dans l'index",
  'Your swipes stay in this browser. No account, no address, nothing sent to the server but the request for more cards.':
    "Vos swipes restent dans ce navigateur. Pas de compte, pas d'adresse, rien n'est envoyé au serveur à part la demande de nouvelles cartes.",

  // Messages
  'Kept. It is on your likes page.': 'Gardée. Elle est dans vos favoris.',
  'Passed. Less like this next deal.': 'Passée. Moins de ce genre dans la prochaine main.',
  'That keep is undone.': 'La carte gardée est revenue.',
  'That pass is undone.': 'Le passage est annulé.',
  'That card has been swiped.': 'Cette carte a déjà été swipée.',
  'That is every card in this hand.': 'Toutes les cartes de cette main sont swipées.',
  'The deck is empty for now.': 'Le deck est vide pour le moment.',
  'New postings arrive with every sweep. Deal another hand, or read what you kept.':
    "De nouvelles annonces arrivent à chaque collecte. Tirez une autre main, ou relisez ce que vous avez gardé.",
  'Your likes': 'Vos favoris',
  'The index did not answer.': "L'index n'a pas répondu.",
  'Reload the page; the deck is a view of the index, and the index is untouched.':
    "Rechargez la page; le deck n'est qu'une vue de l'index, et l'index est intact.",
  'Try again': 'Réessayer',
  'Back to the deck': 'Retour au deck',
  'Drag the card, or use ← pass, → keep, ↑ read, Z undo.': 'Glissez la carte, ou utilisez ← passer, → garder, ↑ lire, Z annuler.',
  'Pass (←)': 'Passer (←)',
  'Keep (→)': 'Garder (→)',
  'Read the posting (↑)': "Lire l'annonce (↑)",
  'Undo (Z)': 'Annuler (Z)',

  // Taste sheet
  'Every belief is two counts': 'Chaque croyance, ce sont deux comptes',
  'A facet is kept as a plus and a minus: how many cards you kept with it, and how many you passed. Forget one and the swipes behind it stay.':
    "Un critère se garde en plus et en moins : combien de cartes gardées le contenaient, et combien de passées. L'oublier ne change pas les swipes déjà faits.",
  'Close': 'Fermer',

  'Level': 'Niveau',
  'Pay': 'Salaire',
  'Where': 'Lieu',
  'Listed by': 'Publiée par',
  'not stated': 'non précisé',
  'unknown': 'inconnu',

  // Likes page
  'Your drawer': 'Votre tiroir',
  'The ones you': 'Celles que vous',
  'kept.': 'avez gardées.',
  'One posting kept on this device. Newest first.': 'Une annonce gardée sur cet appareil. La plus récente en premier.',
  '{n} postings kept on this device. Newest first.': '{n} annonces gardées sur cet appareil. Les plus récentes en premier.',
  'Nothing kept yet. The deck deals a posting at a time; a card kept to the right lands here.':
    "Rien de gardé pour l'instant. Le deck propose une annonce à la fois; une carte glissée à droite arrive ici.",
  'Forget them all': 'Tout oublier',
  'Really forget them all?': 'Vraiment tout oublier ?',
  'Show': 'Afficher',
  'All': 'Toutes',
  'Still open': 'Encore ouvertes',
  'Kept in this browser, never on the server. Clear site data and they are gone.':
    "Gardé dans ce navigateur, jamais sur le serveur. Effacez les données du site et tout disparaît.",
  'Checking the index…': "Vérification de l'index…",
  'The drawer is empty': 'Le tiroir est vide',
  'A kept posting is a maybe, not a yes.': 'Une annonce gardée est un peut-être, pas un oui.',
  'Keep what looks worth a second read; the deck learns the shape of it and deals more like it.':
    "Gardez ce qui mérite une seconde lecture; le deck en apprend la forme et en propose d'autres du même genre.",
  'Open the deck': 'Ouvrir le deck',
  'Every kept posting has closed. Switch back to All to see them.': 'Toutes les annonces gardées sont fermées. Revenez à Toutes pour les voir.',
  'No longer in the index': "N'est plus dans l'index",
  'It may be filled, withdrawn, or the board stopped publishing it.': "Elle est peut-être pourvue, retirée, ou le site a cessé de la publier.",
  'Kept {when},': 'Gardée le {when},',
  'Remove from likes': 'Retirer des favoris',
  'Remove {title} from your likes': 'Retirer {title} de vos favoris',
  'A posting here is a bookmark, not an application. Open it, then apply on the board that published it.':
    "Une annonce ici est un marque-page, pas une candidature. Ouvrez-la, puis postulez sur le site qui l'a publiée.",
  'swipes on this device': 'swipes sur cet appareil',
  'one closed': 'une fermée',
  '{n} closed': '{n} fermées',
  'Narrow the deck': 'Affiner le paquet',
  'Anywhere': 'Partout',
  'Remote only': 'Télétravail uniquement',
  'Up to': "Jusqu'à",
  'Any level': 'Tous niveaux',
  'Junior or entry': 'Junior ou débutant',
  'Mid level': 'Confirmé',
  'Senior too': 'Senior aussi',
  'Listed': 'Publié',
  'Any time': 'À tout moment',
  'This week': 'Cette semaine',
  'Last 24 hours': 'Dernières 24 heures',
  'Last 3 days': '3 derniers jours',
  'Last 7 days': '7 derniers jours',
  'of {index} listed in this period': 'sur {index} publiées sur cette période',
  'Nothing new in 24 hours for these filters.': 'Rien de nouveau en 24 heures avec ces filtres.',
  'Nothing new in 3 days for these filters.': 'Rien de nouveau en 3 jours avec ces filtres.',
  'Nothing new in 7 days for these filters.': 'Rien de nouveau en 7 jours avec ces filtres.',
  'Widen the filters, or deal another hand.': 'Élargissez les filtres, ou tirez une autre main.',
  'Widen the filters': 'Élargir les filtres',
  'This month': 'Ce mois-ci',
  '{shown} of {of} postings match': '{shown} annonces sur {of} correspondent',
  '{shown} of {of} in this deal match': '{shown} sur {of} de ce paquet correspondent',
  '{of} in this deal': '{of} dans ce paquet',
  'of {index} open postings': 'sur {index} annonces ouvertes',
  '{of} postings in this deal': '{of} annonces dans ce paquet',
  'Clear filters': 'Effacer les filtres',
};
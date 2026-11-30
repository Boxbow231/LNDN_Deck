window.chargerJoueurs = async function(userId) {
    try {
        listeJoueurs = await pb.collection('joueurs').getFullList({ filter: `aventure = "${aventureId}"`, sort: 'created', requestKey: null });
        invitationsAventure = await pb.collection('invitations_aventures').getFullList({ filter: `aventure = "${aventureId}"`, expand: 'receveur', requestKey: null });

        let slotsOccupes = listeJoueurs.map(j => j.emplacement).filter(e => e);
        for (let j of listeJoueurs) {
            if (!j.emplacement) {
                for (let i = 1; i <= 4; i++) {
                    if (!slotsOccupes.includes(i)) {
                        j.emplacement = i; slotsOccupes.push(i);
                        await pb.collection('joueurs').update(j.id, { emplacement: i }, { requestKey: null }).catch(e => console.warn(e));
                        break;
                    }
                }
            }
        }
        if (!joueurActif && listeJoueurs.length > 0) joueurActif = listeJoueurs[0];
        afficherJoueurs();
        if (joueurActif) await selectionnerJoueur(joueurActif.id);
    } catch (err) { console.error(err); }
};

window.afficherJoueurs = function() {
    if (!joueursListeEl) return;
    joueursListeEl.innerHTML = '';

    for (let i = 1; i <= 4; i++) {
        // CORRECTION DU BUG : S'il y a un "fantôme" et un "vrai joueur" sur le même emplacement, on garde le vrai joueur !
        const tousLesSlots = listeJoueurs.filter(j => parseInt(j.emplacement) === i);
        const joueurSlot = tousLesSlots.find(j => normaliserIdUtilisateur(j.utilisateur) !== createurAventureId) || tousLesSlots[0];
        
        const invitationEnAttente = invitationsAventure.find(inv => parseInt(inv.emplacement) === i);
        const div = document.createElement('div');
        
        if (joueurSlot) {
            const estActif = joueurActif && joueurActif.id === joueurSlot.id;
            div.className = 'player-item ' + (estActif ? 'active' : '');
            div.style.cssText = 'display: flex; justify-content: space-between; align-items: center;';
            div.onclick = () => selectionnerJoueur(joueurSlot.id);

            const nom = joueurSlot.nom_provisoire || ('Héros ' + i);
            const btnColor = estActif ? '#f4ecd8' : 'var(--encre-noire)';
            
            const joueurUtilisateurId = normaliserIdUtilisateur(joueurSlot.utilisateur);
            const estCreateurMainSlot = (joueurUtilisateurId === createurAventureId && parseInt(joueurSlot.emplacement) === 1);
            // Si c'est le créateur qui gère le slot, mais que ce n'est pas son slot principal (1), c'est un joueur fictif/sans compte
            const estSansCompte = (joueurUtilisateurId === createurAventureId && parseInt(joueurSlot.emplacement) !== 1);
            const estMonSlot = (joueurUtilisateurId === pb.authStore.model.id);

            let afficherBoutonRenommer = false, afficherBoutonRetirer = false, afficherBoutonInviter = false, afficherBoutonAnnuler = false;
            
            if (mesDroits === 'createur' || mesDroits === 'admin') { 
                afficherBoutonRenommer = true; 
                if (!estCreateurMainSlot) {
                    afficherBoutonRetirer = true; 
                    if (estSansCompte) {
                        if (invitationEnAttente) afficherBoutonAnnuler = true;
                        else afficherBoutonInviter = true;
                    }
                }
            } 
            else if (mesDroits === 'deck') { 
                if (estMonSlot) afficherBoutonRenommer = true; 
            }

            // Bloc d'infos du slot
            const infoWrapper = document.createElement('div');

            const slotLabel = document.createElement('div');
            slotLabel.style.cssText = 'font-size: 0.65rem; color: ' + (estActif ? '#dcd0b8' : '#888') + ';';
            slotLabel.textContent = 'Emplacement ' + i;
            if (invitationEnAttente) {
                slotLabel.appendChild(document.createTextNode(' '));
                const invBadge = document.createElement('span');
                invBadge.style.cssText = 'color: #b8860b; font-size: 0.65rem; margin-left: 0.3rem;';
                invBadge.textContent = '(Invitation envoyée)';
                slotLabel.appendChild(invBadge);
            }

            const nomDiv = document.createElement('div');
            nomDiv.textContent = nom;

            const statusSmall = document.createElement('small');
            statusSmall.style.fontSize = '0.75rem';
            statusSmall.textContent = estActif ? '▶ Deck actif' : 'Cliquer pour voir';

            infoWrapper.appendChild(slotLabel);
            infoWrapper.appendChild(nomDiv);
            infoWrapper.appendChild(statusSmall);
            div.appendChild(infoWrapper);

            if (afficherBoutonRenommer || afficherBoutonRetirer || afficherBoutonInviter || afficherBoutonAnnuler) {
                const menuContainer = document.createElement('div');
                menuContainer.className = 'action-menu-container';
                menuContainer.style.marginLeft = 'auto';

                const btnDots = document.createElement('button');
                btnDots.type = 'button';
                btnDots.className = 'btn-dots';
                btnDots.style.cssText = 'color: ' + btnColor + '; padding: 0.2rem 0.5rem;';
                btnDots.textContent = '⋮';
                btnDots.addEventListener('click', (e) => window.toggleMenuJoueur(e, joueurSlot.id));

                const dropdown = document.createElement('div');
                dropdown.id = 'menu-joueur-' + joueurSlot.id;
                dropdown.className = 'dropdown-menu';

                if (afficherBoutonRenommer) {
                    const btnRenommer = document.createElement('button');
                    btnRenommer.type = 'button';
                    btnRenommer.className = 'dropdown-item';
                    btnRenommer.textContent = '✏️ Renommer';
                    btnRenommer.addEventListener('click', (e) => window.renommerJoueur(e, joueurSlot.id, nom));
                    dropdown.appendChild(btnRenommer);
                }

                if (afficherBoutonInviter) {
                    const btnInviter = document.createElement('button');
                    btnInviter.type = 'button';
                    btnInviter.className = 'dropdown-item';
                    btnInviter.textContent = '✉️ Remplacer par un ami';
                    btnInviter.addEventListener('click', (e) => { e.stopPropagation(); window.ouvrirModalInvitation(i); });
                    dropdown.appendChild(btnInviter);
                }

                if (afficherBoutonAnnuler) {
                    const btnAnnuler = document.createElement('button');
                    btnAnnuler.type = 'button';
                    btnAnnuler.className = 'dropdown-item danger';
                    btnAnnuler.textContent = "❌ Annuler l'invitation en cours";
                    btnAnnuler.addEventListener('click', (e) => { e.stopPropagation(); window.annulerInvitationSlot(invitationEnAttente.id); });
                    dropdown.appendChild(btnAnnuler);
                }

                if (afficherBoutonRetirer) {
                    const btnRetirer = document.createElement('button');
                    btnRetirer.type = 'button';
                    btnRetirer.className = 'dropdown-item danger';
                    btnRetirer.textContent = '🗑️ Retirer';
                    btnRetirer.addEventListener('click', (e) => window.supprimerJoueur(e, joueurSlot.id, nom));
                    dropdown.appendChild(btnRetirer);
                }

                menuContainer.appendChild(btnDots);
                menuContainer.appendChild(dropdown);
                div.appendChild(menuContainer);
            }
        } else if (invitationEnAttente) {
            const nomInvite = invitationEnAttente.expand?.receveur?.username || invitationEnAttente.expand?.receveur?.name || 'un ami';
            div.className = 'player-item';
            div.style.cssText = 'display: flex !important; flex-direction: column !important; align-items: stretch !important; gap: 0.5rem; cursor: default; background-color: rgba(218, 165, 32, 0.15); border: 1px dashed #daa520;';

            const reserveTitle = document.createElement('div');
            reserveTitle.style.cssText = 'font-size: 0.8rem; font-weight: bold; color: #b8860b; text-align: center;';
            reserveTitle.textContent = 'Emplacement ' + i + ' (Réservé)';

            const attenteDiv = document.createElement('div');
            attenteDiv.style.cssText = 'font-size: 0.75rem; text-align: center; color: #666; font-style: italic;';
            attenteDiv.textContent = 'En attente de ' + nomInvite + '...';

            div.appendChild(reserveTitle);
            div.appendChild(attenteDiv);

            if (mesDroits === 'createur' || mesDroits === 'admin') {
                const btnAnnulerInv = document.createElement('button');
                btnAnnulerInv.type = 'button';
                btnAnnulerInv.className = 'btn-action btn-danger';
                btnAnnulerInv.style.cssText = 'font-size: 0.75rem; padding: 0.4rem; width: 100% !important; margin: 0;';
                btnAnnulerInv.textContent = "Annuler l'invitation";
                btnAnnulerInv.addEventListener('click', () => window.annulerInvitationSlot(invitationEnAttente.id));
                div.appendChild(btnAnnulerInv);
            }
        } else {
            div.className = 'player-item';
            div.style.cssText = 'display: flex !important; flex-direction: column !important; align-items: stretch !important; gap: 0.5rem; cursor: default; background-color: rgba(255, 255, 255, 0.2);';

            const libreTitle = document.createElement('div');
            libreTitle.style.cssText = 'font-size: 0.8rem; font-weight: bold; color: #666; text-align: center;';
            libreTitle.textContent = 'Emplacement ' + i + ' (Libre)';
            div.appendChild(libreTitle);

            if (mesDroits !== 'spectateur') {
                const inputSlot = document.createElement('input');
                inputSlot.type = 'text';
                inputSlot.id = 'input-slot-' + i;
                inputSlot.placeholder = 'Nom du héros ' + i + '...';
                inputSlot.style.cssText = 'width: 100%; box-sizing: border-box; padding: 0.4rem; font-size: 0.8rem; text-align: center; border: 1px solid var(--encre-noire); margin: 0;';
                div.appendChild(inputSlot);

                const boutonsRow = document.createElement('div');
                boutonsRow.style.cssText = 'display: flex; gap: 0.3rem; width: 100%;';

                const btnCreer = document.createElement('button');
                btnCreer.type = 'button';
                btnCreer.className = 'btn-action';
                btnCreer.style.cssText = 'flex: 1 !important; width: 100% !important; font-size: 0.75rem; padding: 0.4rem; margin: 0;';
                btnCreer.textContent = '+ Créer';
                btnCreer.addEventListener('click', () => window.creerJoueurSlot(i));
                boutonsRow.appendChild(btnCreer);

                if (mesDroits === 'createur' || mesDroits === 'admin') {
                    const btnInviterSlot = document.createElement('button');
                    btnInviterSlot.type = 'button';
                    btnInviterSlot.className = 'btn-action';
                    btnInviterSlot.style.cssText = 'flex: 1 !important; width: 100% !important; font-size: 0.75rem; padding: 0.4rem; margin: 0;';
                    btnInviterSlot.textContent = '+ Inviter';
                    btnInviterSlot.addEventListener('click', () => window.ouvrirModalInvitation(i));
                    boutonsRow.appendChild(btnInviterSlot);
                }

                div.appendChild(boutonsRow);
            }
        }
        joueursListeEl.appendChild(div);
    }
};

window.creerJoueurSlot = async function(slotId) {
    const input = document.getElementById('input-slot-' + slotId);
    const nom = input ? input.value.trim() : '';
    if (!nom) { alert("Veuillez entrer un nom pour ce héros."); return; }
    try {
        const nouveauJoueur = await pb.collection('joueurs').create({ aventure: aventureId, utilisateur: createurAventureId, nom_provisoire: nom, emplacement: parseInt(slotId) });
        await pb.collection('decks').create({ joueur: nouveauJoueur.id, cartes: DECKS_DE_BASE[slotId] || DECKS_DE_BASE[1] });
        listeJoueurs.push(nouveauJoueur); joueurActif = nouveauJoueur; 
        afficherJoueurs(); await selectionnerJoueur(nouveauJoueur.id); await majCompteCartes(); rafraichirCatalogueAffichage();
    } catch (err) { alert("Erreur de création."); }
};

window.toggleMenuJoueur = function(event, joueurId) {
    event.stopPropagation(); 
    document.querySelectorAll('.dropdown-menu').forEach(m => { if (m.id !== 'menu-joueur-' + joueurId) m.classList.remove('show'); });
    const menu = document.getElementById('menu-joueur-' + joueurId);
    if (menu) menu.classList.toggle('show');
};
window.addEventListener('click', () => document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('show')));

window.renommerJoueur = async function(event, joueurId, ancienNom) {
    event.stopPropagation(); document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('show'));
    const nouveauNom = prompt("Nouveau nom du héros :", ancienNom);
    if (!nouveauNom || nouveauNom.trim() === "" || nouveauNom.trim() === ancienNom) return;
    try {
        await pb.collection('joueurs').update(joueurId, { nom_provisoire: nouveauNom.trim() }, { requestKey: null });
        const j = listeJoueurs.find(j => j.id === joueurId);
        if (j) j.nom_provisoire = nouveauNom.trim();
        if (joueurActif && joueurActif.id === joueurId) deckTitreJoueurEl.textContent = 'Deck : ' + nouveauNom.trim();
        afficherJoueurs();
    } catch (err) { alert("Impossible de renommer ce héros."); }
};

window.supprimerJoueur = async function(event, joueurId, nom) {
    event.stopPropagation(); document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('show'));
    if (!confirm(`Es-tu sûr de vouloir retirer "${nom}" ?`)) return;
    try {
        const decks = await pb.collection('decks').getFullList({ filter: `joueur = "${joueurId}"`, requestKey: null });
        for (const d of decks) await pb.collection('decks').delete(d.id, { requestKey: null });
        await pb.collection('joueurs').delete(joueurId, { requestKey: null });
        if (joueurActif && joueurActif.id === joueurId) joueurActif = null;
        await chargerParticipants(); await chargerJoueurs(pb.authStore.model.id);
    } catch (err) { alert("Erreur (403)."); }
};
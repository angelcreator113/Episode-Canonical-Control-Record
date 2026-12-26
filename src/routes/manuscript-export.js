/**
 * manuscript-export.js
 * src/routes/manuscript-export.js
 *
 * Manuscript export — DOCX and PDF from approved/edited lines only.
 *
 * Routes:
 *   GET /api/v1/export/book/:bookId/docx   → Download Word document
 *   GET /api/v1/export/book/:bookId/pdf    → Download PDF
 *   GET /api/v1/export/book/:bookId/meta   → Export metadata (word count, chapters, etc)
 *
 * Register in app.js:
 *   const manuscriptExportRoutes = require('./routes/manuscript-export');
 *   app.use('/api/v1/export', manuscriptExportRoutes);
 *
 * Dependencies:
 *   npm install docx pdfkit
 */

'use strict';

const express  = require('express');
const router   = express.Router();
const _path    = require('path');

// CP1 WP3: lazy-noop fallback removed. F-AUTH-2 fix (lazy-init in
// middleware/auth.js) makes require() boot-safe — direct destructuring
// import is now correct.
//
// F-AUTH-1 Step 3 CP9 (D12) made these three GETs public (Tier 4: the F-Auth-3
// polymorphic factory, degrading on Cognito infra failure; the §5.21 9th
// cumulative instance). Evoni, 2026-10-15, asked "should anyone with the link
// be able to download your memoir without signing in?": "no". They now take
// requireAuth. The Export panel downloads through apiClient, which sends the
// token, so its buttons keep working.
const { requireAuth } = require('../middleware/auth');
// Protected production answers are never written down by a cache. Placed on
// each protected GET rather than on the router, and first in each chain, so
// the header is on an authentication refusal as much as on a success. The
// existing authentication and ownership rules are unchanged: these reads
// stay the book owner's, not an administrator's.
const { noStoreProtected } = require('../middleware/noStoreProtected');

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * fetchBook(db, bookId)
 * Returns book with chapters → lines, all sorted, approved/edited only.
 */
async function fetchBook(db, bookId) {
  const { StorytellerBook, StorytellerChapter, StorytellerLine } = db;

  const book = await StorytellerBook.findByPk(bookId, {
    include: [{
      model:   StorytellerChapter,
      as:      'chapters',
      include: [{
        model: StorytellerLine,
        as:    'lines',
      }],
    }],
  });

  if (!book) return null;

  // Sort chapters and filter lines
  const sorted = (book.chapters || [])
    .slice()
    .sort((a, b) => (a.order_index || a.sort_order || 0) - (b.order_index || b.sort_order || 0));
  const all = sorted
    .map(ch => ({
      id:           ch.id,
      title:        ch.title || 'Untitled Chapter',
      chapter_type: ch.chapter_type || 'chapter',
      part_number:  ch.part_number || null,
      part_title:   ch.part_title || null,
      lines: (ch.lines || ch.storyteller_lines || [])
        .filter(l => ['approved', 'edited'].includes(l.status))
        .sort((a, b) => (a.order_index || a.sort_order || 0) - (b.order_index || b.sort_order || 0))
        .map(l => ({
          id:         l.id,
          content:    l.content || l.text || '',
          source_type: l.source_type,
          source_tags: l.source_tags || {},
        }))
        .filter(l => l.content.trim().length > 0),
    }));
  const chapters = all.filter(ch => ch.lines.length > 0);

  // Only approved/edited lines are exported. A chapter with none is left
  // out, and said so (the book side check, 2026-10-20): it has words not yet
  // approved in Review (draft prose or unapproved lines), or nothing yet.
  const skippedChapters = sorted
    .filter((ch, i) => all[i].lines.length === 0)
    .map((ch) => {
      const hasWords = String(ch.draft_prose || '').trim().length > 0
        || (ch.lines || ch.storyteller_lines || []).some(l => String(l.content || l.text || '').trim().length > 0);
      return { title: ch.title || 'Untitled Chapter', reason: hasWords ? 'not_approved' : 'empty' };
    });

  const wordCount = chapters
    .flatMap(ch => ch.lines)
    .reduce((sum, l) => sum + l.content.trim().split(/\s+/).filter(Boolean).length, 0);

  return {
    id:           book.id,
    title:        book.title || 'Untitled',
    description:  book.description || '',
    // The book's column is character_name; `character` was never one, so
    // the title page never showed whose memoir it is.
    character:    book.character_name || '',
    author_name:  book.author_name || '',
    front_matter: book.front_matter || {},
    back_matter:  book.back_matter || {},
    chapters,
    skippedChapters,
    wordCount,
    chapterCount: chapters.length,
    lineCount:    chapters.flatMap(ch => ch.lines).length,
  };
}

/**
 * isLalaLine(line)
 * Returns true if this line is a Lala proto-voice moment.
 */
function isLalaLine(line) {
  const tags = line.source_tags || {};
  return (
    tags.lala === true ||
    tags.suggestion_type === 'lala' ||
    line.source_type === 'lala'
  );
}

/**
 * safeFilename(title)
 * Converts book title to a safe filename.
 */
function safeFilename(title) {
  return (title || 'manuscript')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 50);
}

// ── META endpoint ──────────────────────────────────────────────────────────

router.get('/book/:bookId/meta', noStoreProtected, requireAuth, async (req, res) => {
  try {
    const db   = req.app.get('db') || require('../models');
    const book = await fetchBook(db, req.params.bookId);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const WORDS_PER_MINUTE = 250;

    res.json({
      title:         book.title,
      character:     book.character,
      word_count:    book.wordCount,
      chapter_count: book.chapterCount,
      line_count:    book.lineCount,
      // Chapters not in the export, and why: 'not_approved' (words waiting
      // in Review) or 'empty'.
      skipped_chapters: book.skippedChapters,
      not_approved_count: book.skippedChapters.filter(c => c.reason === 'not_approved').length,
      reading_minutes: Math.max(1, Math.round(book.wordCount / WORDS_PER_MINUTE)),
      chapters: book.chapters.map(ch => ({
        title:      ch.title,
        line_count: ch.lines.length,
        word_count: ch.lines.reduce((sum, l) =>
          sum + l.content.trim().split(/\s+/).filter(Boolean).length, 0),
      })),
    });
  } catch (err) {
    console.error('GET /export/meta error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── DOCX export ────────────────────────────────────────────────────────────

router.get('/book/:bookId/docx', noStoreProtected, requireAuth, async (req, res) => {
  try {
    const db   = req.app.get('db') || require('../models');
    const book = await fetchBook(db, req.params.bookId);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const {
      Document, Packer, Paragraph, TextRun,
      AlignmentType, HeadingLevel: _HeadingLevel, PageBreak,
      PageNumber, NumberFormat: _NumberFormat, Footer, Header: _Header,
    } = require('docx');

    const children = [];

    // ── Title page ──────────────────────────────────────────────────────
    if (book.character) {
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 2880 }, // 2 inches from top
        children: [
          new TextRun({
            text: book.character.toUpperCase(),
            font: 'Georgia',
            size: 18,
            color: 'C9A84C',
            characterSpacing: 200,
          }),
        ],
      }));
    }

    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: book.character ? 180 : 2880, after: 0 },
      children: [
        new TextRun({
          text: book.title,
          font: 'Georgia',
          size: 52,
          bold: true,
          italics: true,
          color: '1C1917',
        }),
      ],
    }));

    if (book.description) {
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 360, after: 0 },
        children: [
          new TextRun({
            text: book.description,
            font: 'Georgia',
            size: 22,
            italics: true,
            color: '44403C',
          }),
        ],
      }));
    }

    // Word count + date
    const exportDate = new Date().toLocaleDateString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric',
    });
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 720, after: 0 },
      children: [
        new TextRun({
          text: `${book.wordCount.toLocaleString()} words  ·  ${book.chapterCount} chapter${book.chapterCount !== 1 ? 's' : ''}  ·  ${exportDate}`,
          font: 'Courier New',
          size: 16,
          color: '78716C',
        }),
      ],
    }));

    // Page break after title
    children.push(new Paragraph({
      children: [new PageBreak()],
    }));

    // ── Helper: centered italic page ─────────────────────────────────
    const addFrontMatterPage = function(title, body, { italic = true, afterBreak = true } = {}) {
      if (!body || !body.trim()) return;
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 2160, after: 360 },
        children: [
          new TextRun({
            text: title.toUpperCase(),
            font: 'Courier New',
            size: 16,
            color: 'C9A84C',
            characterSpacing: 200,
          }),
        ],
      }));
      body.split(/\n\n+/).forEach(para => {
        children.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 200, after: 200 },
          children: [
            new TextRun({
              text: para.trim(),
              font: 'Georgia',
              size: 24,
              italics: italic,
              color: '1C1917',
            }),
          ],
        }));
      });
      if (afterBreak) {
        children.push(new Paragraph({ children: [new PageBreak()] }));
      }
    };

    // ── Front Matter ─────────────────────────────────────────────────
    const fm = book.front_matter || {};

    // Copyright page
    if (fm.copyright || book.author_name) {
      const copyrightText = fm.copyright
        || `Copyright © ${new Date().getFullYear()} ${book.author_name || book.character || ''}\nAll rights reserved.`;
      addFrontMatterPage('Copyright', copyrightText, { italic: false });
    }

    // Dedication
    if (fm.dedication) {
      addFrontMatterPage('Dedication', fm.dedication);
    }

    // Epigraph
    if (fm.epigraph) {
      const epiText = fm.epigraph_attribution
        ? `${fm.epigraph}\n\n— ${fm.epigraph_attribution}`
        : fm.epigraph;
      addFrontMatterPage('Epigraph', epiText);
    }

    // Foreword
    if (fm.foreword) {
      addFrontMatterPage('Foreword', fm.foreword, { italic: false });
    }

    // Preface
    if (fm.preface) {
      addFrontMatterPage('Preface', fm.preface, { italic: false });
    }

    // ── Helper: Roman numeral ────────────────────────────────────────
    const toRoman = function(n) {
      const vals = [1000,900,500,400,100,90,50,40,10,9,5,4,1];
      const syms = ['M','CM','D','CD','C','XC','L','XL','X','IX','V','IV','I'];
      let r = '';
      for (let i = 0; i < vals.length; i++) {
        while (n >= vals[i]) { r += syms[i]; n -= vals[i]; }
      }
      return r;
    };

    // ── Chapters (with Part dividers and chapter type labels) ────────
    let lastPart = null;
    let chapterNum = 0; // running count of regular chapters only

    book.chapters.forEach((chapter, chIdx) => {

      // Part divider page
      if (chapter.part_number && chapter.part_number !== lastPart) {
        lastPart = chapter.part_number;
        children.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 3600 },
          children: [
            new TextRun({
              text: `PART ${toRoman(chapter.part_number)}`,
              font: 'Courier New',
              size: 28,
              color: 'C9A84C',
              characterSpacing: 300,
            }),
          ],
        }));
        if (chapter.part_title) {
          children.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 360, after: 720 },
            children: [
              new TextRun({
                text: chapter.part_title,
                font: 'Georgia',
                size: 36,
                italics: true,
                color: '1C1917',
              }),
            ],
          }));
        }
        children.push(new Paragraph({ children: [new PageBreak()] }));
      }

      // Chapter type label
      const cType = chapter.chapter_type || 'chapter';
      let chapterLabel;
      if (cType === 'chapter') {
        chapterNum++;
        chapterLabel = String(chapterNum).padStart(2, '0');
      } else {
        chapterLabel = cType.charAt(0).toUpperCase() + cType.slice(1);
      }

      // Chapter number / type
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 720, after: 180 },
        children: [
          new TextRun({
            text: chapterLabel,
            font: 'Courier New',
            size: 18,
            color: 'C9A84C',
            characterSpacing: 200,
          }),
        ],
      }));

      // Chapter title
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 720 },
        children: [
          new TextRun({
            text: chapter.title,
            font: 'Georgia',
            size: 36,
            italics: true,
            bold: true,
            color: '1C1917',
          }),
        ],
      }));

      // Chapter rule (em dashes)
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 480 },
        children: [
          new TextRun({
            text: '— — —',
            font: 'Georgia',
            size: 20,
            color: 'C9A84C',
          }),
        ],
      }));

      // Lines
      chapter.lines.forEach((line, lineIdx) => {
        const lala = isLalaLine(line);

        children.push(new Paragraph({
          alignment: AlignmentType.LEFT,
          indent: lala
            ? { left: 720 }  // Lala lines indented
            : undefined,
          spacing: {
            before: lala ? 240 : lineIdx === 0 ? 0 : 0,
            after:  lala ? 240 : 200,
            line:   lala ? 360 : 340,    // 1.8 / 1.7 line spacing (240 = single)
          },
          children: [
            new TextRun({
              text:    line.content,
              font:    'Georgia',
              size:    lala ? 22 : 24,   // 11pt / 12pt
              italics: lala,
              color:   lala ? 'C9A84C' : '1C1917',
            }),
          ],
        }));
      });

      // Chapter break — page break before next chapter (not after last)
      if (chIdx < book.chapters.length - 1) {
        children.push(new Paragraph({
          children: [new PageBreak()],
        }));
      }
    });

    // ── Back Matter ──────────────────────────────────────────────────────
    const bm = book.back_matter || {};

    const addBackMatterSection = function(title, body) {
      if (!body || !body.trim()) return;
      // Page break before each back matter section
      children.push(new Paragraph({ children: [new PageBreak()] }));
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 2160, after: 480 },
        children: [
          new TextRun({
            text: title.toUpperCase(),
            font: 'Courier New',
            size: 20,
            color: 'C9A84C',
            characterSpacing: 200,
          }),
        ],
      }));
      // Rule
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 480 },
        children: [
          new TextRun({ text: '— — —', font: 'Georgia', size: 20, color: 'C9A84C' }),
        ],
      }));
      body.split(/\n\n+/).forEach(para => {
        children.push(new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { before: 120, after: 200, line: 340 },
          children: [
            new TextRun({
              text: para.trim(),
              font: 'Georgia',
              size: 24,
              color: '1C1917',
            }),
          ],
        }));
      });
    };

    if (bm.about_author)     addBackMatterSection('About the Author', bm.about_author);
    if (bm.acknowledgments)  addBackMatterSection('Acknowledgments', bm.acknowledgments);
    if (bm.glossary)         addBackMatterSection('Glossary', bm.glossary);
    if (bm.appendix)         addBackMatterSection('Appendix', bm.appendix);
    if (bm.bibliography)     addBackMatterSection('Bibliography', bm.bibliography);
    if (bm.notes)            addBackMatterSection('Notes', bm.notes);

    // ── Build document ────────────────────────────────────────────────────
    const doc = new Document({
      styles: {
        default: {
          document: {
            run: {
              font: 'Georgia',
              size: 24,
              color: '1C1917',
            },
          },
        },
      },
      sections: [{
        properties: {
          page: {
            size:   { width: 12240, height: 15840 },  // US Letter
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    font:     'Courier New',
                    size:     16,
                    color:    '78716C',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      }],
    });

    const buffer = await Packer.toBuffer(doc);
    const filename = `${safeFilename(book.title)}.docx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    // How many chapters this file leaves out because their words are not approved yet.
    res.setHeader('X-Export-Not-Approved', String(book.skippedChapters.filter(c => c.reason === 'not_approved').length));
    res.send(buffer);

  } catch (err) {
    console.error('GET /export/docx error:', err);
    // If docx package not installed, return helpful error
    if (err.code === 'MODULE_NOT_FOUND') {
      return res.status(500).json({
        error: 'docx package not installed',
        fix:   'Run: npm install docx',
      });
    }
    res.status(500).json({ error: err.message });
  }
});

// ── PDF export ─────────────────────────────────────────────────────────────

router.get('/book/:bookId/pdf', noStoreProtected, requireAuth, async (req, res) => {
  try {
    const db   = req.app.get('db') || require('../models');
    const book = await fetchBook(db, req.params.bookId);
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const PDFDocument = require('pdfkit');

    const doc      = new PDFDocument({
      size:    'LETTER',
      margins: { top: 72, bottom: 72, left: 90, right: 90 },
      info: {
        Title:    book.title,
        Author:   book.character || 'Prime Studios',
        Creator:  'Prime Studios — LalaVerse',
        Subject:  book.description || '',
      },
    });

    // Collect buffer
    const chunks = [];
    doc.on('data',  chunk => chunks.push(chunk));

    await new Promise((resolve, reject) => {
      doc.on('end',   resolve);
      doc.on('error', reject);

      // ── Fonts ──────────────────────────────────────────────────────────
      const SERIF = 'Times-Roman';
      const SERIF_ITALIC = 'Times-Italic';
      const _SERIF_BOLD  = 'Times-Bold';
      const SERIF_BOLD_I = 'Times-BoldItalic';
      const MONO  = 'Courier';

      const GOLD   = '#C9A84C';
      const INK    = '#1C1917';
      const MUTED  = '#78716C';
      const W      = doc.page.width  - 180; // content width (90 margins each side)
      const CX     = doc.page.width / 2;    // center x

      // ── Title page ────────────────────────────────────────────────────
      const titleY = doc.page.height * 0.28;
      doc.y = titleY;

      if (book.character) {
        doc
          .font(MONO)
          .fontSize(9)
          .fillColor(GOLD)
          .text(book.character.toUpperCase(), 90, doc.y, {
            align: 'center', width: W, characterSpacing: 3,
          });
        doc.moveDown(0.8);
      }

      doc
        .font(SERIF_BOLD_I)
        .fontSize(32)
        .fillColor(INK)
        .text(book.title, 90, doc.y, { align: 'center', width: W });

      if (book.description) {
        doc.moveDown(1);
        doc
          .font(SERIF_ITALIC)
          .fontSize(13)
          .fillColor('#44403C')
          .text(book.description, 90, doc.y, { align: 'center', width: W });
      }

      // Gold rule
      doc.moveDown(2);
      const ruleY = doc.y;
      doc
        .moveTo(CX - 36, ruleY)
        .lineTo(CX + 36, ruleY)
        .strokeColor(GOLD)
        .lineWidth(0.5)
        .stroke();

      // Metadata
      doc.moveDown(1.5);
      const exportDate = new Date().toLocaleDateString('en-US', {
        year: 'numeric', month: 'long', day: 'numeric',
      });
      doc
        .font(MONO)
        .fontSize(8)
        .fillColor(MUTED)
        .text(
          `${book.wordCount.toLocaleString()} words  ·  ${book.chapterCount} chapter${book.chapterCount !== 1 ? 's' : ''}  ·  ${exportDate}`,
          90, doc.y, { align: 'center', width: W }
        );

      // ── Helper: PDF front/back matter page ────────────────────────────
      function pdfMatterPage(title, body, { italic = false } = {}) {
        if (!body || !body.trim()) return;
        doc.addPage();
        doc.y = doc.page.height * 0.25;
        doc
          .font(MONO).fontSize(9).fillColor(GOLD)
          .text(title.toUpperCase(), 90, doc.y, { align: 'center', width: W, characterSpacing: 3 });
        doc.moveDown(1.5);
        const mRuleY = doc.y;
        doc.moveTo(CX - 24, mRuleY).lineTo(CX + 24, mRuleY).strokeColor(GOLD).lineWidth(0.4).stroke();
        doc.moveDown(1.5);
        body.split(/\n\n+/).forEach(para => {
          if (doc.y > doc.page.height - 108) { doc.addPage(); doc.y = 72; }
          doc
            .font(italic ? SERIF_ITALIC : SERIF).fontSize(12).fillColor(INK)
            .text(para.trim(), 90, doc.y, { width: W, align: 'center', lineGap: 4 });
          doc.moveDown(0.8);
        });
      }

      function toRomanPdf(n) {
        const vals = [1000,900,500,400,100,90,50,40,10,9,5,4,1];
        const syms = ['M','CM','D','CD','C','XC','L','XL','X','IX','V','IV','I'];
        let r = '';
        for (let i = 0; i < vals.length; i++) {
          while (n >= vals[i]) { r += syms[i]; n -= vals[i]; }
        }
        return r;
      }

      // ── Front Matter ──────────────────────────────────────────────────
      const fm = book.front_matter || {};

      if (fm.copyright || book.author_name) {
        const cpText = fm.copyright
          || `Copyright © ${new Date().getFullYear()} ${book.author_name || book.character || ''}\nAll rights reserved.`;
        pdfMatterPage('Copyright', cpText);
      }
      if (fm.dedication) pdfMatterPage('Dedication', fm.dedication, { italic: true });
      if (fm.epigraph) {
        const epiText = fm.epigraph_attribution
          ? `${fm.epigraph}\n\n— ${fm.epigraph_attribution}`
          : fm.epigraph;
        pdfMatterPage('Epigraph', epiText, { italic: true });
      }
      if (fm.foreword) pdfMatterPage('Foreword', fm.foreword);
      if (fm.preface)  pdfMatterPage('Preface', fm.preface);

      // ── Chapters (with Part dividers + chapter types) ─────────────────
      let lastPartPdf = null;
      let chapterNumPdf = 0;

      book.chapters.forEach((chapter, _chIdx) => {

        // Part divider page
        if (chapter.part_number && chapter.part_number !== lastPartPdf) {
          lastPartPdf = chapter.part_number;
          doc.addPage();
          doc.y = doc.page.height * 0.35;
          doc
            .font(MONO).fontSize(16).fillColor(GOLD)
            .text(`PART ${toRomanPdf(chapter.part_number)}`, 90, doc.y, {
              align: 'center', width: W, characterSpacing: 4,
            });
          if (chapter.part_title) {
            doc.moveDown(1);
            doc
              .font(SERIF_BOLD_I).fontSize(24).fillColor(INK)
              .text(chapter.part_title, 90, doc.y, { align: 'center', width: W });
          }
        }

        doc.addPage();

        // Chapter type label
        const cType = chapter.chapter_type || 'chapter';
        let chLabel;
        if (cType === 'chapter') {
          chapterNumPdf++;
          chLabel = String(chapterNumPdf).padStart(2, '0');
        } else {
          chLabel = cType.charAt(0).toUpperCase() + cType.slice(1);
        }

        // Chapter number / type
        doc
          .font(MONO)
          .fontSize(9)
          .fillColor(GOLD)
          .text(chLabel, 90, 72, {
            align: 'center', width: W, characterSpacing: 3,
          });

        doc.moveDown(0.6);

        // Chapter title
        doc
          .font(SERIF_BOLD_I)
          .fontSize(22)
          .fillColor(INK)
          .text(chapter.title, 90, doc.y, { align: 'center', width: W });

        doc.moveDown(0.8);

        // Rule
        const chRuleY = doc.y;
        doc
          .moveTo(CX - 24, chRuleY)
          .lineTo(CX + 24, chRuleY)
          .strokeColor(GOLD)
          .lineWidth(0.4)
          .stroke();

        doc.moveDown(2);

        // Lines
        chapter.lines.forEach((line, _lineIdx) => {
          const lala = isLalaLine(line);

          // Check if we need a new page (leave 72pt bottom margin)
          if (doc.y > doc.page.height - 108) {
            doc.addPage();
            doc.y = 72;
          }

          if (lala) {
            // Lala — gold italic, indented
            doc
              .font(SERIF_ITALIC)
              .fontSize(11)
              .fillColor(GOLD)
              .text(line.content, 126, doc.y, {  // 36pt extra indent
                width: W - 36,
                align: 'left',
                lineGap: 4,
              });
            doc.moveDown(0.9);
          } else {
            // Normal line
            doc
              .font(SERIF)
              .fontSize(12)
              .fillColor(INK)
              .text(line.content, 90, doc.y, {
                width: W,
                align: 'left',
                lineGap: 4,
              });
            doc.moveDown(0.6);
          }
        });
      });

      // ── Back Matter (PDF) ────────────────────────────────────────────
      const bmPdf = book.back_matter || {};

      function pdfBackSection(title, body) {
        if (!body || !body.trim()) return;
        doc.addPage();
        doc.y = 72;
        doc
          .font(MONO).fontSize(11).fillColor(GOLD)
          .text(title.toUpperCase(), 90, doc.y, { align: 'center', width: W, characterSpacing: 3 });
        doc.moveDown(0.8);
        const bsRuleY = doc.y;
        doc.moveTo(CX - 24, bsRuleY).lineTo(CX + 24, bsRuleY).strokeColor(GOLD).lineWidth(0.4).stroke();
        doc.moveDown(1.5);
        body.split(/\n\n+/).forEach(para => {
          if (doc.y > doc.page.height - 108) { doc.addPage(); doc.y = 72; }
          doc
            .font(SERIF).fontSize(12).fillColor(INK)
            .text(para.trim(), 90, doc.y, { width: W, align: 'left', lineGap: 4 });
          doc.moveDown(0.6);
        });
      }

      if (bmPdf.about_author)    pdfBackSection('About the Author', bmPdf.about_author);
      if (bmPdf.acknowledgments) pdfBackSection('Acknowledgments', bmPdf.acknowledgments);
      if (bmPdf.glossary)        pdfBackSection('Glossary', bmPdf.glossary);
      if (bmPdf.appendix)        pdfBackSection('Appendix', bmPdf.appendix);
      if (bmPdf.bibliography)    pdfBackSection('Bibliography', bmPdf.bibliography);
      if (bmPdf.notes)           pdfBackSection('Notes', bmPdf.notes);

      // ── Page numbers ─────────────────────────────────────────────────
      const pageCount = doc.bufferedPageRange
        ? doc.bufferedPageRange().count
        : null;

      if (pageCount && doc.switchToPage) {
        // Skip title page (page 0)
        for (let i = 1; i < pageCount; i++) {
          doc.switchToPage(i);
          doc
            .font(MONO)
            .fontSize(8)
            .fillColor(MUTED)
            .text(
              String(i),
              0,
              doc.page.height - 54,
              { align: 'center', width: doc.page.width }
            );
        }
      }

      doc.end();
    });

    const buffer   = Buffer.concat(chunks);
    const filename = `${safeFilename(book.title)}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    // How many chapters this file leaves out because their words are not approved yet.
    res.setHeader('X-Export-Not-Approved', String(book.skippedChapters.filter(c => c.reason === 'not_approved').length));
    res.send(buffer);

  } catch (err) {
    console.error('GET /export/pdf error:', err);
    if (err.code === 'MODULE_NOT_FOUND') {
      return res.status(500).json({
        error: 'pdfkit package not installed',
        fix:   'Run: npm install pdfkit',
      });
    }
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

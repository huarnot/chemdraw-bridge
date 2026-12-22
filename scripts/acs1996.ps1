# ChemDraw's built-in "ACS Document 1996" style.
# Values mirror the installed ACS Document 1996.cds template.
function Set-Acs1996Style($document) {
  $s = $document.Settings
  $s.ChainAngle = 120
  $s.BondSpacing = 18.5
  $s.HashSpacing = 2.5
  $s.BondLength = 14.4
  $s.LineWidth = 0.6
  $s.BoldWidth = 2
  $s.MarginWidth = 1.6
  $s.LabelFont = 3
  $s.LabelSize = 10
  $s.LabelFace = 96
  $s.LabelJustification = 5
  $s.LabelLineHeight = 0
  $s.CaptionFont = 3
  $s.CaptionSize = 10
  $s.CaptionFace = 0
  $s.CaptionJustification = 0
  $s.CaptionLineHeight = 0.05
  $s.InterpretChemically = $true
  $s.ShowAtomQuery = $true
  $s.ShowAtomStereo = $false
  $s.ShowAtomNumber = $false
  $s.ShowBondQuery = $true
  $s.ShowBondStereo = $false
  $s.ShowBondRxn = $true
  # Color defaults to black; assigning Color here can fault ChemDraw COM.
  $s.BackgroundColor = 16777215
  $s.ShowTerminalCarbonLabels = $false
  $s.ShowNonTerminalCarbonLabels = $false
  $s.HideImplicitHydrogens = $false
  $s.ShowAtomEnhancedStereo = $true
  $s.AminoAcidTermini = 1
  $s.ShowSequenceTermini = $true
  $s.ShowSequenceBonds = $true
  $s.ResidueWrapCount = 40
  $s.ResidueBlockCount = 10
  $s.ShowSequenceUnlinkedBranches = $false
}

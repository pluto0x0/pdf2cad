using System;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.IO;

// Input is the internal CADFlow model-space DXF, not an arbitrary user's DWG.
internal static class WriteDwg
{
    private static CadDocument Rebuild(CadDocument source)
    {
        // Start with native DWG dictionaries and owners. Copying all DXF
        // metadata can produce ErrorStatus=53 when AutoCAD opens the file.
        var version = source.Header.Version;
        if (version != ACadVersion.AC1021 && version != ACadVersion.AC1024 && version != ACadVersion.AC1027)
            throw new NotSupportedException("Invalid CADFlow drawing version.");
        var doc = new CadDocument(version);
        // AutoCAD inherits this flag from model space when inserting the DWG
        // as a block. ACadSharp defaults newly created space records to false.
        doc.ModelSpace.IsExplodable = true;
        doc.PaperSpace.IsExplodable = true;
        // CADFlow has no TABLE entities. The default table style fails AUDIT.
        doc.RootDictionary.Remove("ACAD_TABLESTYLE");
        doc.Header.InsUnits = source.Header.InsUnits;
        doc.Header.MeasurementUnits = source.Header.MeasurementUnits;
        doc.Header.ModelSpaceExtMin = source.Header.ModelSpaceExtMin;
        doc.Header.ModelSpaceExtMax = source.Header.ModelSpaceExtMax;
        doc.ModelSpace.Layout.MinExtents = source.ModelSpace.Layout.MinExtents;
        doc.ModelSpace.Layout.MaxExtents = source.ModelSpace.Layout.MaxExtents;
        var view = doc.VPorts["*Active"];
        var original = source.VPorts["*Active"];
        view.Center = original.Center;
        view.ViewHeight = original.ViewHeight;
        view.AspectRatio = original.AspectRatio;
        view.ShowGrid = false;

        foreach (var entity in source.Entities)
        {
            var clone = (Entity)entity.Clone();
            // Clone() omits ACAD/DSTYLE overrides, including hole tolerances.
            foreach (var entry in entity.ExtendedData)
                clone.ExtendedData.Add(entry.Key.Name, entry.Value);
            doc.Entities.Add(clone);
        }
        foreach (var block in doc.BlockRecords)
            foreach (var entity in block.Entities)
            {
                // DXF may omit group 73. DWG requires a valid line spacing mode.
                var text = entity as MText;
                if (text != null && text.LineSpacingStyle == LineSpacingStyleType.None)
                    text.LineSpacingStyle = LineSpacingStyleType.AtLeast;
            }
        return doc;
    }

    private static int Main()
    {
        try
        {
            var source = DxfReader.Read("in.dxf", new DxfReaderConfiguration { Failsafe = false }, null);
            DwgWriter.Write("out.dwg", Rebuild(source));
            var result = DwgReader.Read("out.dwg", new DwgReaderConfiguration { Failsafe = false }, null);
            if (!result.ModelSpace.IsExplodable || !result.PaperSpace.IsExplodable)
                throw new InvalidOperationException("DWG space records do not allow exploding.");
            DxfWriter.Write("check.dxf", result, false);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
